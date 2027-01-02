import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { passesServerDietaryFilter } from "../_shared/exclusions.ts";
import {
  CuratedListResolution,
  getBoostSetForCategory,
  getRestrictSetForCategory,
  normalizeBaseCategory,
  resolveClientCuratedLists,
} from "../_shared/curatedLists.ts";

/**
 * Unified recipe data structure for MacroStack catalog and user custom recipes.
 */
export interface UnifiedRecipe {
  id: string | number;
  slug?: string | null;
  user_id?: string | null;
  source: "macrostack_catalog" | "user_custom" | "local" | string;
  name: string;
  title?: string;
  description?: string | null;
  image_url: string | null;
  images?: string[];
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  prep_time: number;
  cook_time?: string;
  total_time?: string;
  servings?: number;
  tags?: string[];
  meal_types?: string[];
  allergens?: string[];
  ingredients?: string[];
  ingredient_quantities?: string[];
  instructions?: string[];
  has_valid_image?: boolean;
  similarity?: number;
  is_coach_curated?: boolean;
  curated_mode?: "boost" | "restrict" | null;
}

export interface RequestPayload {
  action?: "search" | "get_recipe" | "fetch_deck" | "fetch_catalog" | "fetch_exclusion_vocab" | "list_user_stacks" | "create_recipe" | "update_recipe" | "delete_recipe";
  id?: string | number;
  recipe_id?: string | number;
  recipe?: Record<string, any>;
  updates?: Record<string, any>;
  targetCalories?: number;
  targetProtein?: number;
  targetCarbs?: number;
  targetFats?: number;
  target_calories?: number;
  target_protein?: number;
  target_carbs?: number;
  target_fats?: number;
  tolerance?: number;
  limit?: number;
  pageSize?: number;
  page?: number;
  query?: string;
  search?: string;
  selectedTag?: string | null;
  mealType?: string | null;
  protein?: string | null;
  sortBy?: "recommended" | "fewest_ingredients" | "highest_protein" | "under_30_mins";
  under30Mins?: boolean;
  sortByProtein?: boolean;
  simplicitySort?: boolean;
  excludeIds?: (string | number)[];
}

/**
 * Forces HTTP image links to HTTPS to satisfy modern mobile security & ATS requirements.
 */
export function enforceHttps(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("http://")) {
    return "https://" + trimmed.slice(7);
  }
  if (trimmed.startsWith("//")) {
    return "https:" + trimmed;
  }
  return trimmed;
}

const SAFE_STORAGE_PATH_RE = /^[a-zA-Z0-9._/-]+$/;

export function extractOwnedRecipeStoragePath(
  value: unknown,
  userId: string
): string | null {
  if (typeof value !== "string" || !userId) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  let candidate: string | null = null;
  if (trimmed.startsWith("storage://pt-notes/")) {
    candidate = trimmed.slice("storage://pt-notes/".length).split("?")[0];
  } else {
    const publicMarker = "/storage/v1/object/public/pt-notes/";
    const idx = trimmed.indexOf(publicMarker);
    if (idx !== -1) {
      candidate = trimmed.slice(idx + publicMarker.length).split("?")[0];
    }
  }

  if (!candidate) return null;
  if (
    candidate.startsWith("/") ||
    candidate.includes("..") ||
    !SAFE_STORAGE_PATH_RE.test(candidate) ||
    !candidate.startsWith(`${userId}/recipes/`)
  ) {
    return null;
  }
  return candidate;
}

export function normalizeStoredRecipeImageValue(
  value: unknown,
  userId: string
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes("/storage/v1/object/sign/")) {
    return null;
  }
  const ownedPath = extractOwnedRecipeStoragePath(trimmed, userId);
  if (ownedPath) {
    return `storage://pt-notes/${ownedPath}`;
  }
  // Reject local device URIs (file://, content://) or non-HTTPS URLs
  if (!trimmed.toLowerCase().startsWith("https://")) {
    return null;
  }
  return enforceHttps(trimmed);
}

export async function signPrivateRecipeImages<T extends Record<string, any>>(
  supabase: SupabaseClient,
  recipes: T[],
  userId: string | null
): Promise<T[]> {
  if (!userId || !Array.isArray(recipes) || recipes.length === 0) {
    return recipes;
  }

  const pathsToSign = new Set<string>();
  for (const r of recipes) {
    if (!r || r.user_id !== userId) continue;
    const mainPath = extractOwnedRecipeStoragePath(r.image_url, userId);
    if (mainPath) pathsToSign.add(mainPath);
    if (Array.isArray(r.images)) {
      for (const img of r.images) {
        const imgPath = extractOwnedRecipeStoragePath(img, userId);
        if (imgPath) pathsToSign.add(imgPath);
      }
    }
  }

  if (pathsToSign.size === 0) return recipes;

  const uniquePaths = Array.from(pathsToSign);
  const signedMap = new Map<string, string>();
  const { data: signedRows, error: signErr } = await supabase.storage
    .from("pt-notes")
    .createSignedUrls(uniquePaths, 3600);

  if (!signErr && Array.isArray(signedRows)) {
    for (let i = 0; i < uniquePaths.length; i++) {
      const signedUrl = signedRows[i]?.signedUrl;
      if (typeof signedUrl === "string" && signedUrl.startsWith("https://")) {
        signedMap.set(uniquePaths[i], signedUrl);
      }
    }
  }

  return recipes.map((r) => {
    if (!r || r.user_id !== userId) return r;
    const mainPath = extractOwnedRecipeStoragePath(r.image_url, userId);
    const signedMain = mainPath ? signedMap.get(mainPath) ?? null : r.image_url;
    const signedImages = Array.isArray(r.images)
      ? r.images
          .map((img: unknown) => {
            const p = extractOwnedRecipeStoragePath(img, userId);
            return p ? signedMap.get(p) ?? null : img;
          })
          .filter(Boolean)
      : r.images;

    return {
      ...r,
      image_url: signedMain,
      images: signedImages,
    };
  });
}

export function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((v) => String(v).trim()).filter(Boolean);
        }
      } catch {
        // Fallback to single item
      }
    }
    return [trimmed];
  }
  return [];
}

export function parsePrepTime(val: unknown): number {
  if (typeof val === "number" && !Number.isNaN(val)) {
    return Math.max(0, Math.round(val));
  }
  if (typeof val === "string") {
    const match = val.match(/\d+/);
    if (match) {
      return parseInt(match[0], 10);
    }
  }
  return 0;
}

export function resolveImageUrl(item: any): string | null {
  let url: string | null = null;
  if (item?.image_url && typeof item.image_url === "string") {
    url = item.image_url;
  } else if (Array.isArray(item?.images) && item.images.length > 0) {
    url = typeof item.images[0] === "string" ? item.images[0] : null;
  } else if (typeof item?.images === "string" && item.images.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(item.images);
      if (Array.isArray(parsed) && parsed.length > 0) {
        url = typeof parsed[0] === "string" ? parsed[0] : null;
      }
    } catch {
      // Ignore
    }
  }
  return enforceHttps(url);
}

const RECIPE_SELECT_COLUMNS =
  "id, slug, source, user_id, title, description, image_url, images, calories, protein, carbs, fats, prep_time, cook_time, total_time, servings, tags, meal_types, allergens, ingredients, ingredient_quantities, instructions, has_valid_image, is_community, moderation_status";

export function mapLocalRecipeToUnified(raw: any): UnifiedRecipe {
  const imageUrl = resolveImageUrl(raw);
  return {
    id: raw.id,
    slug: raw.slug ?? null,
    user_id: raw.user_id ?? null,
    source: raw.source || "macrostack_catalog",
    name: String(raw.title || raw.name || "Untitled Meal"),
    title: String(raw.title || raw.name || "Untitled Meal"),
    description: raw.description ?? null,
    image_url: imageUrl,
    images: imageUrl ? [imageUrl] : [],
    calories: Math.round(Number(raw.calories) || 0),
    protein: Math.round(Number(raw.protein) || 0),
    carbs: Math.round(Number(raw.carbs) || 0),
    fats: Math.round(Number(raw.fats) || 0),
    prep_time: parsePrepTime(raw.prep_time),
    cook_time: String(raw.cook_time || "0"),
    total_time: String(raw.total_time || raw.prep_time || "0"),
    servings: Number(raw.servings) || 1,
    tags: parseStringArray(raw.tags),
    meal_types: parseStringArray(raw.meal_types),
    allergens: parseStringArray(raw.allergens),
    ingredients: parseStringArray(raw.ingredients),
    ingredient_quantities: parseStringArray(raw.ingredient_quantities),
    instructions: parseStringArray(raw.instructions),
    has_valid_image: Boolean(raw.has_valid_image ?? imageUrl),
    similarity: typeof raw.similarity === "number" ? raw.similarity : undefined,
  };
}

export async function fetchLocalRecipeDetail(
  supabase: SupabaseClient,
  idOrSlug: string | number,
  userId?: string | null,
  curatedIds?: Set<string>
): Promise<any | null> {
  const rawKey = String(idOrSlug).trim();
  if (!rawKey) return null;

  const isNumeric = /^\d+$/.test(rawKey);
  const query = supabase
    .from("recipes")
    .select("*")
    .neq("source", "fatsecret_cache");

  const { data, error } = isNumeric
    ? await query.eq("id", Number(rawKey)).maybeSingle()
    : await query.eq("slug", rawKey).maybeSingle();

  if (error || !data) return null;

  const isCatalogPublic =
    data.source === "macrostack_catalog" && data.has_valid_image === true;
  const isApprovedCommunity =
    data.is_community === true &&
    data.moderation_status === "approved" &&
    data.has_valid_image === true;
  const isOwner = Boolean(userId && data.user_id === userId);
  const isCurated = Boolean(curatedIds && curatedIds.has(String(data.id)));
  if (!isCatalogPublic && !isApprovedCommunity && !isOwner && !isCurated) {
    return null;
  }

  const imageUrl = resolveImageUrl(data);
  return {
    ...data,
    source: data.source || "macrostack_catalog",
    tags: parseStringArray(data.tags),
    meal_types: parseStringArray(data.meal_types),
    allergens: parseStringArray(data.allergens),
    image_url: imageUrl,
    images: imageUrl ? [imageUrl] : (Array.isArray(data.images) ? data.images : []),
  };
}

export function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function seedDeckOrder<T extends { id?: string | number }>(
  items: T[],
  seed: string | null | undefined
): T[] {
  if (!seed) return shuffleArray(items);
  return [...items].sort((a, b) => {
    const hashFor = (id: string | number | undefined): number => {
      const input = `${seed}:${String(id ?? "")}`;
      let h = 2166136261;
      for (let i = 0; i < input.length; i++) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return h >>> 0;
    };
    const ha = hashFor(a.id);
    const hb = hashFor(b.id);
    if (ha !== hb) return ha - hb;
    return String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });
}

const EDGE_PROTEIN_SYNONYMS: Record<string, string[]> = {
  chicken: ["chicken", "poultry"],
  beef: ["beef", "steak", "mince", "sirloin", "ribeye", "brisket"],
  fish: ["fish", "salmon", "tuna", "cod", "haddock", "prawn", "shrimp", "mackerel", "trout", "sea bass", "seabass", "seafood", "halibut"],
  "plant-based": ["plant-based", "plant based", "vegan", "vegetarian", "tofu", "tempeh", "lentil", "chickpea", "black bean", "kidney bean", "edamame", "seitan"],
};

function normalizeMealTypeToken(val: string): string {
  const clean = val.toLowerCase().trim();
  if (clean === "snacks") return "snack";
  if (clean === "breakfasts") return "breakfast";
  if (clean === "lunches") return "lunch";
  if (clean === "dinners") return "dinner";
  return clean;
}

function matchesCatalogFilters(r: UnifiedRecipe, targets: RequestPayload): boolean {
  const tags = (Array.isArray(r.tags) ? r.tags : []).map((t) => String(t).toLowerCase());
  const mealTypes = (Array.isArray(r.meal_types) ? r.meal_types : []).map((m) => String(m).toLowerCase());
  const title = String(r.title || r.name || "").toLowerCase();
  const description = String(r.description || "").toLowerCase();
  const ings = (Array.isArray(r.ingredients) ? r.ingredients : []).map((i) => String(i).toLowerCase());

  if (targets.mealType && targets.mealType.trim() !== "") {
    const mt = normalizeMealTypeToken(targets.mealType);
    const hasMealType =
      mealTypes.some((m) => {
        const nm = normalizeMealTypeToken(m);
        return nm === mt || nm.includes(mt) || mt.includes(nm);
      }) ||
      tags.some((t) => normalizeMealTypeToken(t) === mt || t.includes(mt)) ||
      title.includes(mt);
    if (!hasMealType) return false;
  }

  if (targets.protein && targets.protein.trim() !== "") {
    const pk = targets.protein.trim().toLowerCase();
    const keywords = EDGE_PROTEIN_SYNONYMS[pk] || [pk];
    const hasProtein = keywords.some(
      (kw) => tags.some((t) => t.includes(kw)) || title.includes(kw) || ings.some((i) => i.includes(kw))
    );
    if (!hasProtein) return false;
  }

  if (targets.selectedTag && targets.selectedTag.trim() !== "") {
    const st = targets.selectedTag.trim().toLowerCase();
    if (!tags.some((t) => t.includes(st)) && !title.includes(st) && !ings.some((i) => i.includes(st))) return false;
  }

  const rawSearch = (targets.query || targets.search || "").trim().toLowerCase();
  if (rawSearch) {
    const terms = rawSearch.split(/\s+/).filter(Boolean);
    for (const term of terms) {
      const matched =
        title.includes(term) ||
        description.includes(term) ||
        tags.some((t) => t.includes(term)) ||
        mealTypes.some((m) => m.includes(term)) ||
        ings.some((i) => i.includes(term));
      if (!matched) return false;
    }
  }

  const resolvedSort = targets.sortBy || (targets.under30Mins ? "under_30_mins" : "recommended");
  if (resolvedSort === "under_30_mins" || targets.under30Mins) {
    if (parsePrepTime(r.total_time || r.prep_time) > 30) return false;
  }

  return true;
}

function applyCatalogSort(list: UnifiedRecipe[], targets: RequestPayload): UnifiedRecipe[] {
  const resolvedSort =
    targets.sortBy ||
    (targets.simplicitySort ? "fewest_ingredients" : targets.sortByProtein ? "highest_protein" : "recommended");

  if (resolvedSort === "fewest_ingredients") {
    return [...list].sort((a, b) => (a.ingredients?.length ?? 999) - (b.ingredients?.length ?? 999));
  }
  if (resolvedSort === "highest_protein") {
    return [...list].sort((a, b) => (Number(b.protein) || 0) - (Number(a.protein) || 0));
  }
  return list;
}

export interface ProfileDietaryContext {
  hardExclusions?: string[];
  dietaryPreferences?: string[];
}

export async function fetchLocalUnifiedRecipes(
  supabase: SupabaseClient,
  targets: RequestPayload = {},
  userId?: string | null,
  dietaryContext?: ProfileDietaryContext
): Promise<UnifiedRecipe[]> {
  const limit = Math.min(Math.max(targets.limit ?? targets.pageSize ?? 20, 1), 200);
  const page = Math.max(targets.page ?? 1, 1);
  const offset = (page - 1) * limit;
  const hasSearch = Boolean((targets.query || targets.search || "").trim());
  const hasFilters = Boolean(
    hasSearch || targets.mealType || targets.protein || targets.selectedTag || targets.under30Mins ||
    (targets.sortBy && targets.sortBy !== "recommended") || targets.simplicitySort || targets.sortByProtein
  );
  const hasExclusions = Boolean(
    (dietaryContext?.hardExclusions && dietaryContext.hardExclusions.length > 0) ||
    (dietaryContext?.dietaryPreferences && dietaryContext.dietaryPreferences.length > 0)
  );

  const visibilityFilter = userId
    ? `and(source.eq.macrostack_catalog,has_valid_image.eq.true),and(is_community.eq.true,moderation_status.eq.approved,has_valid_image.eq.true),user_id.eq.${userId}`
    : "and(source.eq.macrostack_catalog,has_valid_image.eq.true),and(is_community.eq.true,moderation_status.eq.approved,has_valid_image.eq.true)";

  let query = supabase
    .from("recipes")
    .select(RECIPE_SELECT_COLUMNS)
    .neq("source", "fatsecret_cache")
    .or(visibilityFilter)
    .order("id", { ascending: true });

  // Expand fetch window whenever searching, filtering, applying exclusions, requesting full catalogue, or fetching swipe deck
  query = (hasSearch || hasFilters || hasExclusions || limit > 40 || targets.action === "fetch_deck")
    ? query.range(0, 499)
    : query.range(offset, offset + limit - 1);

  const { data } = await query;
  let mapped = (data || []).map(mapLocalRecipeToUnified);

  if (targets.action === "fetch_catalog") {
    mapped = mapped.filter(
      (r) =>
        !(
          Array.isArray(r.tags) &&
          r.tags.some((t: string) => String(t).toLowerCase() === "macrostack_stack")
        )
    );
  }

  if (hasExclusions) {
    mapped = mapped.filter((r) =>
      passesServerDietaryFilter(r, dietaryContext?.dietaryPreferences, dietaryContext?.hardExclusions)
    );
  }

  // In fetch_catalog cold-start / fallback mode, exclude only left/disliked swipes.
  if (userId && targets.action !== "fetch_deck") {
    const [dislikedSwipesRes, prefsRes] = await Promise.all([
      supabase
        .from("swipes")
        .select("recipe_id")
        .eq("user_id", userId)
        .in("direction", ["left", "dislike"]),
      supabase
        .from("user_preferences")
        .select("disliked_recipe_ids")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);

    const excludedSet = new Set<string>();
    for (const s of dislikedSwipesRes.data || []) excludedSet.add(String(s.recipe_id));
    for (const id of prefsRes.data?.disliked_recipe_ids || []) excludedSet.add(String(id));

    if (excludedSet.size > 0) {
      mapped = mapped.filter((r) => !excludedSet.has(String(r.id)));
    }
  }

  if (hasFilters) {
    mapped = applyCatalogSort(mapped.filter((r) => matchesCatalogFilters(r, targets)), targets);
    return mapped.slice(offset, offset + limit);
  }
  if (hasExclusions) {
    return mapped.slice(offset, offset + limit);
  }
  return mapped;
}

export async function fetchPersonalizedCatalog(
  supabase: SupabaseClient,
  targets: RequestPayload = {},
  userId?: string | null,
  dietaryContext?: ProfileDietaryContext
): Promise<UnifiedRecipe[]> {
  const limit = Math.min(Math.max(targets.limit ?? targets.pageSize ?? 20, 1), 200);
  const page = Math.max(targets.page ?? 1, 1);
  const offset = (page - 1) * limit;
  const hasSearch = Boolean((targets.query || targets.search || "").trim());
  const hasFilters = Boolean(
    hasSearch || targets.mealType || targets.protein || targets.selectedTag || targets.under30Mins ||
    (targets.sortBy && targets.sortBy !== "recommended") || targets.simplicitySort || targets.sortByProtein
  );

  if (userId) {
    try {
      const { data, error } = await supabase.rpc("match_recipes_vector", {
        p_user_id: userId,
        p_limit: Math.max(offset + limit, 200),
        p_threshold: 0.0,
      });

      if (!error && Array.isArray(data) && data.length > 0) {
        const seen = new Set<string>();
        let results: UnifiedRecipe[] = [];
        for (const raw of data) {
          const unified = mapLocalRecipeToUnified(raw);
          const idStr = String(unified.id);
          if (seen.has(idStr)) continue;
          if (
            targets.action === "fetch_catalog" &&
            Array.isArray(unified.tags) &&
            unified.tags.some((t: string) => String(t).toLowerCase() === "macrostack_stack")
          ) {
            continue;
          }
          if (!passesServerDietaryFilter(unified, dietaryContext?.dietaryPreferences, dietaryContext?.hardExclusions)) {
            continue;
          }
          seen.add(idStr);
          results.push(unified);
        }

        if (hasFilters || limit > 40) {
          if (hasFilters) {
            results = results.filter((r) => matchesCatalogFilters(r, targets));
          }
          if (results.length < offset + limit) {
            const dbFallback = await fetchLocalUnifiedRecipes(
              supabase,
              { ...targets, page: 1, limit: 200 },
              userId,
              dietaryContext
            );
            for (const item of dbFallback) {
              if (!seen.has(String(item.id))) {
                seen.add(String(item.id));
                results.push(item);
              }
            }
          }
          if (hasFilters) {
            results = applyCatalogSort(results, targets);
          }
        }

        if (results.length > offset) {
          return results.slice(offset, offset + limit);
        }
        if (results.length > 0 && page > 1) {
          return [];
        }
      }
    } catch (rpcErr) {
      console.warn("[get-recipes] match_recipes_vector exception, falling back:", rpcErr);
    }
  }

  return fetchLocalUnifiedRecipes(supabase, targets, userId, dietaryContext);
}

function applyCuratedListPreferences(
  recipes: UnifiedRecipe[],
  targets: RequestPayload,
  curated: CuratedListResolution
): { recipes: UnifiedRecipe[]; curatedFallbackApplied: boolean } {
  if (!curated.hasActiveAssignments) {
    return { recipes, curatedFallbackApplied: false };
  }

  const requestedCategory = normalizeBaseCategory(targets.mealType);
  const restrictSet = getRestrictSetForCategory(curated, requestedCategory);
  const boostSet = getBoostSetForCategory(curated, requestedCategory);

  let working = recipes;
  let curatedFallbackApplied = false;

  if (restrictSet && restrictSet.size > 0) {
    const filtered = working.filter((r) => restrictSet.has(String(r.id)));
    if (filtered.length > 0) {
      working = filtered;
    } else {
      curatedFallbackApplied = true;
    }
  }

  const annotated = working.map((r) => {
    const idStr = String(r.id);
    const isRestrict = Boolean(restrictSet?.has(idStr));
    const isBoost = boostSet.has(idStr);
    return {
      ...r,
      is_coach_curated: curated.allCuratedRecipeIds.has(idStr),
      curated_mode: isRestrict ? ("restrict" as const) : isBoost ? ("boost" as const) : null,
    };
  });

  const resolvedSort = targets.sortBy || "recommended";
  if (resolvedSort === "recommended" && boostSet.size > 0) {
    const boosted: UnifiedRecipe[] = [];
    const standard: UnifiedRecipe[] = [];
    for (const r of annotated) {
      if (boostSet.has(String(r.id))) boosted.push(r);
      else standard.push(r);
    }
    return { recipes: [...boosted, ...standard], curatedFallbackApplied };
  }

  return { recipes: annotated, curatedFallbackApplied };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req, { methods: "POST, GET, OPTIONS" });
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing Authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !supabaseKey) {
      return new Response(
        JSON.stringify({ error: "Server configuration incomplete." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    let userId: string | null = null;
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (token) {
      try {
        const { data: userData, error: userErr } = await supabase.auth.getUser(token);
        if (!userErr && userData?.user) {
          userId = userData.user.id;
        }
      } catch {
        userId = null;
      }
    }

    if (!userId) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: Invalid or expired token." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: banProfile, error: banErr } = await supabase
      .from("profiles")
      .select("id, trainer_id, client_state, is_banned, banned_reason, hard_exclusions, dietary_preferences, subscription_tier, is_pro, trial_tier, trial_ends_at, subscription_expires_at")
      .eq("id", userId)
      .maybeSingle();

    if (banErr) {
      console.error("[get-recipes] Ban check error:", banErr.message);
      return new Response(
        JSON.stringify({ error: "Service temporarily unavailable. Please try again shortly." }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (banProfile?.is_banned) {
      return new Response(
        JSON.stringify({
          error:
            banProfile.banned_reason ||
            "Your account has been suspended. Please contact support.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const dietaryContext: ProfileDietaryContext = {
      hardExclusions: Array.isArray(banProfile?.hard_exclusions) ? banProfile.hard_exclusions : [],
      dietaryPreferences: Array.isArray(banProfile?.dietary_preferences) ? banProfile.dietary_preferences : [],
    };
    const curatedLists = await resolveClientCuratedLists(supabase, banProfile);

    let body: RequestPayload = {};
    if (req.method === "POST") {
      body = await req.json().catch(() => ({}));
    }

    if (body.action === "fetch_exclusion_vocab") {
      const { data: vocabRows, error: vocabErr } = await supabase
        .from("recipes")
        .select("id, title, ingredients, allergens, tags")
        .eq("source", "macrostack_catalog")
        .eq("has_valid_image", true)
        .limit(250);

      if (vocabErr) {
        console.error("[get-recipes] fetch_exclusion_vocab error:", vocabErr.message);
        return new Response(
          JSON.stringify({ error: "Unable to load ingredient vocabulary right now." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({ recipes: vocabRows ?? [] }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (body.action === "fetch_catalog") {
      const personalizedRecipes = await fetchPersonalizedCatalog(supabase, body, userId, dietaryContext);
      const { recipes: curatedRecipes, curatedFallbackApplied } = applyCuratedListPreferences(
        personalizedRecipes,
        body,
        curatedLists
      );
      const signedCatalog = await signPrivateRecipeImages(supabase, curatedRecipes, userId);
      return new Response(
        JSON.stringify({
          data: signedCatalog,
          recipes: signedCatalog,
          count: signedCatalog.length,
          curated_fallback_applied: curatedFallbackApplied,
        }),
        {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    if (body.action === "list_user_stacks") {
      const { data: stackRows, error: stackErr } = await supabase
        .from("recipes")
        .select(RECIPE_SELECT_COLUMNS)
        .eq("user_id", userId)
        .eq("source", "user_custom")
        .contains("tags", ["macrostack_stack"])
        .order("id", { ascending: false })
        .limit(50);

      if (stackErr) {
        console.error("[get-recipes] list_user_stacks error:", stackErr.message);
        return new Response(
          JSON.stringify({ error: "Unable to load your saved Stacks right now." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const mappedStacks = await signPrivateRecipeImages(
        supabase,
        (stackRows ?? []).map(mapLocalRecipeToUnified),
        userId
      );
      return new Response(
        JSON.stringify({
          recipes: mappedStacks,
          data: mappedStacks,
          saved_stack_count: mappedStacks.length,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (body.action === "create_recipe") {
      if (!userId) {
        return new Response(
          JSON.stringify({ error: "Unauthorized" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const r = body.recipe || {};
      const parsedTags = parseStringArray(r.tags);

      // Server-authoritative 1-Stack save limit for Free / non-smart_kitchen trainer-linked users
      if (parsedTags.includes("macrostack_stack")) {
        const isActiveTrainerLinked = Boolean(
          banProfile?.trainer_id && banProfile?.client_state !== "deactivated"
        );
        let hasUnlimitedStacks = false;

        if (isActiveTrainerLinked) {
          const { data: licenseRow } = await supabase
            .from("trainer_licenses")
            .select("add_ons, expires_at")
            .eq("trainer_id", banProfile!.trainer_id)
            .eq("is_active", true)
            .maybeSingle();
          const notExpired =
            !licenseRow?.expires_at || new Date(licenseRow.expires_at).getTime() > Date.now();
          const addOns =
            notExpired && Array.isArray(licenseRow?.add_ons)
              ? licenseRow.add_ons.map((a: unknown) => String(a))
              : [];
          const smartKitchenKeys = [
            "smart_kitchen",
            "smart_label_scanner",
            "recipe_ocr",
            "web_recipe_importer",
            "cooking_mode",
            "ai_meal_planner",
            "grocery_analytics",
            "flex_stack_builder",
          ];
          const trainerOwnsSmartKitchen = smartKitchenKeys.some((k) => addOns.includes(k));
          if (trainerOwnsSmartKitchen) {
            const { data: suiteAccess } = await supabase
              .from("trainer_client_suite_access")
              .select("enabled")
              .eq("trainer_id", banProfile!.trainer_id)
              .eq("client_id", userId)
              .eq("suite_key", "smart_kitchen")
              .eq("enabled", true)
              .maybeSingle();
            hasUnlimitedStacks = Boolean(suiteAccess?.enabled);
          }
        } else {
          const tier = String(banProfile?.subscription_tier || "free").toLowerCase();
          const expiresAtMs = banProfile?.subscription_expires_at
            ? Date.parse(String(banProfile.subscription_expires_at))
            : NaN;
          const withinGrace =
            Number.isFinite(expiresAtMs) && expiresAtMs + 24 * 60 * 60 * 1000 > Date.now();
          const trialEndsMs = banProfile?.trial_ends_at
            ? Date.parse(String(banProfile.trial_ends_at))
            : NaN;
          const activeTrial =
            (banProfile?.trial_tier === "pro" || banProfile?.trial_tier === "athlete") &&
            Number.isFinite(trialEndsMs) &&
            trialEndsMs > Date.now();
          hasUnlimitedStacks =
            Boolean(banProfile?.is_pro) ||
            tier === "pro" ||
            tier === "athlete" ||
            withinGrace ||
            activeTrial;
        }

        if (!hasUnlimitedStacks) {
          const { count: existingStackCount, error: countErr } = await supabase
            .from("recipes")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId)
            .eq("source", "user_custom")
            .contains("tags", ["macrostack_stack"]);

          if (countErr) {
            console.error("[get-recipes] stack count error:", countErr.message);
            return new Response(
              JSON.stringify({ error: "Unable to verify saved Stack limit right now." }),
              { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          if ((existingStackCount ?? 0) >= 1) {
            if (isActiveTrainerLinked) {
              return new Response(
                JSON.stringify({
                  code: "STACK_LIMIT_COACH_LOCKED",
                  error: "Your account currently includes 1 saved Stack.",
                }),
                { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
              );
            }
            return new Response(
              JSON.stringify({
                code: "STACK_LIMIT_REACHED",
                error: "Free accounts can save 1 custom Stack. Upgrade to Pro for unlimited Stacks.",
              }),
              { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
        }
      }

      const insertPayload = {
        user_id: userId,
        source: "user_custom",
        visibility: "private",
        is_community: false,
        moderation_status: "pending",
        image_type: r.image_type ?? null,
        title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : "Custom Recipe",
        description: typeof r.description === "string" && r.description.trim() ? r.description.trim() : null,
        prep_time: String(r.prep_time ?? "15 mins"),
        cook_time: String(r.cook_time ?? "N/A"),
        total_time: String(r.total_time ?? r.prep_time ?? "15 mins"),
        ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
        ingredient_quantities: Array.isArray(r.ingredient_quantities) ? r.ingredient_quantities : [],
        instructions: Array.isArray(r.instructions) ? r.instructions : [],
        tags: parseStringArray(r.tags),
        meal_types: parseStringArray(r.meal_types),
        allergens: parseStringArray(r.allergens),
        calories: Math.round(Number(r.calories) || 0),
        protein: Math.round(Number(r.protein) || 0),
        carbs: Math.round(Number(r.carbs) || 0),
        fats: Math.round(Number(r.fats) || 0),
        saturated_fats: Math.round(Number(r.saturated_fats) || 0),
        cholesterol: Math.round(Number(r.cholesterol) || 0),
        sodium: Math.round(Number(r.sodium) || 0),
        fiber: Math.round(Number(r.fiber) || 0),
        sugar: Math.round(Number(r.sugar) || 0),
        servings: Math.max(1, Number(r.servings) || 1),
        image_url: normalizeStoredRecipeImageValue(r.image_url ?? null, userId),
        images: Array.isArray(r.images)
          ? r.images
              .map((img: unknown) => normalizeStoredRecipeImageValue(img, userId))
              .filter(Boolean)
          : [],
        has_valid_image: Boolean(
          r.has_valid_image ?? normalizeStoredRecipeImageValue(r.image_url ?? null, userId)
        ),
      };

      const { data: created, error: createErr } = await supabase
        .from("recipes")
        .insert(insertPayload)
        .select()
        .single();

      if (createErr) {
        console.error("[get-recipes] create_recipe error:", createErr.message);
        return new Response(
          JSON.stringify({ error: "Could not save recipe right now." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const [signedCreated] = await signPrivateRecipeImages(supabase, [created], userId);
      return new Response(
        JSON.stringify({ data: signedCreated, recipe: signedCreated }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (body.action === "update_recipe") {
      if (!userId) {
        return new Response(
          JSON.stringify({ error: "Unauthorized" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const numericId = Number(body.id ?? body.recipe_id);
      if (isNaN(numericId)) {
        return new Response(
          JSON.stringify({ error: "Invalid recipe ID" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Verify ownership before applying updates
      const { data: existingRecipe, error: lookupErr } = await supabase
        .from("recipes")
        .select("id, user_id, image_url")
        .eq("id", numericId)
        .maybeSingle();

      if (lookupErr || !existingRecipe) {
        return new Response(
          JSON.stringify({ error: "Recipe not found." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (existingRecipe.user_id !== userId) {
        return new Response(
          JSON.stringify({ error: "You do not have permission to edit this recipe." }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const u = body.updates || {};
      const safeUpdates: Record<string, any> = {
        is_community: false,
        moderation_status: "pending",
      };
      if (typeof u.title === "string") safeUpdates.title = u.title.trim();
      if (typeof u.description === "string") safeUpdates.description = u.description.trim();
      if (typeof u.prep_time === "string") safeUpdates.prep_time = u.prep_time;
      if (typeof u.cook_time === "string") safeUpdates.cook_time = u.cook_time;
      if (typeof u.total_time === "string") safeUpdates.total_time = u.total_time;
      if (typeof u.servings === "number") safeUpdates.servings = Math.max(1, u.servings);
      if (typeof u.calories === "number") safeUpdates.calories = Math.round(u.calories);
      if (typeof u.protein === "number") safeUpdates.protein = Math.round(u.protein);
      if (typeof u.carbs === "number") safeUpdates.carbs = Math.round(u.carbs);
      if (typeof u.fats === "number") safeUpdates.fats = Math.round(u.fats);
      if (Array.isArray(u.ingredients)) safeUpdates.ingredients = u.ingredients;
      if (Array.isArray(u.ingredient_quantities)) safeUpdates.ingredient_quantities = u.ingredient_quantities;
      if (Array.isArray(u.instructions)) safeUpdates.instructions = u.instructions;
      if (Array.isArray(u.tags)) safeUpdates.tags = parseStringArray(u.tags);
      if (Array.isArray(u.meal_types)) safeUpdates.meal_types = parseStringArray(u.meal_types);
      if (Array.isArray(u.allergens)) safeUpdates.allergens = parseStringArray(u.allergens);
      if (u.image_url === null) {
        const oldPath = extractOwnedRecipeStoragePath(existingRecipe.image_url, userId);
        if (oldPath) {
          await supabase.storage.from("pt-notes").remove([oldPath]).catch(() => {});
        }
        safeUpdates.image_url = null;
        safeUpdates.images = [];
        safeUpdates.has_valid_image = false;
      } else if (typeof u.image_url === "string" && u.image_url.trim()) {
        const safeImageUrl = normalizeStoredRecipeImageValue(u.image_url.trim(), userId);
        if (safeImageUrl) {
          safeUpdates.image_url = safeImageUrl;
          safeUpdates.images = [safeImageUrl];
          safeUpdates.has_valid_image = true;
        }
      }

      const { data: updated, error: updateErr } = await supabase
        .from("recipes")
        .update(safeUpdates)
        .eq("id", numericId)
        .eq("user_id", userId)
        .select()
        .single();

      if (updateErr) {
        console.error("[get-recipes] update_recipe error:", updateErr.message);
        return new Response(
          JSON.stringify({ error: "Could not update recipe right now." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (safeUpdates.image_url && existingRecipe.image_url !== safeUpdates.image_url) {
        const oldPath = extractOwnedRecipeStoragePath(existingRecipe.image_url, userId);
        if (oldPath) {
          await supabase.storage.from("pt-notes").remove([oldPath]).catch(() => {});
        }
      }

      const [signedUpdated] = await signPrivateRecipeImages(supabase, [updated], userId);
      return new Response(
        JSON.stringify({ data: signedUpdated, recipe: signedUpdated }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (body.action === "delete_recipe") {
      if (!userId) {
        return new Response(
          JSON.stringify({ error: "Unauthorized" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const numericId = Number(body.id ?? body.recipe_id);
      if (!Number.isFinite(numericId) || !Number.isInteger(numericId) || numericId <= 0) {
        return new Response(
          JSON.stringify({ error: "Invalid recipe ID" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: existingToDelete, error: lookupErr } = await supabase
        .from("recipes")
        .select("id, image_url")
        .eq("id", numericId)
        .eq("user_id", userId)
        .eq("source", "user_custom")
        .maybeSingle();

      if (lookupErr) {
        console.error("[get-recipes] delete_recipe lookup error:", lookupErr.message);
        return new Response(
          JSON.stringify({ error: "Could not delete recipe right now." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!existingToDelete) {
        return new Response(
          JSON.stringify({ error: "Recipe not found." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const storagePath = extractOwnedRecipeStoragePath(existingToDelete.image_url, userId);
      if (storagePath) {
        await supabase.storage.from("pt-notes").remove([storagePath]).catch(() => {});
      }

      const { data: deletedRows, error: deleteErr } = await supabase
        .from("recipes")
        .delete()
        .eq("id", numericId)
        .eq("user_id", userId)
        .eq("source", "user_custom")
        .select("id");

      if (deleteErr) {
        console.error("[get-recipes] delete_recipe error:", deleteErr.message);
        return new Response(
          JSON.stringify({ error: "Could not delete recipe right now." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!deletedRows || deletedRows.length === 0) {
        return new Response(
          JSON.stringify({ error: "Recipe not found." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      await supabase
        .from("recipe_bookmarks")
        .delete()
        .eq("user_id", userId)
        .eq("recipe_id", String(numericId));

      return new Response(
        JSON.stringify({ deleted: true, id: numericId }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const targetId = body.id || body.recipe_id;
    if (body.action === "get_recipe" || (targetId && !body.action)) {
      const idStr = String(targetId || "").trim();
      const recipe = idStr
        ? await fetchLocalRecipeDetail(supabase, idStr, userId, curatedLists.allCuratedRecipeIds)
        : null;

      if (!recipe) {
        return new Response(
          JSON.stringify({ error: "Recipe not found." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const [signedRecipe] = await signPrivateRecipeImages(supabase, [recipe], userId);
      const recipeIdStr = String(signedRecipe.id);
      const isRestrict =
        curatedLists.restrictGlobal.has(recipeIdStr) ||
        Object.values(curatedLists.restrictByCategory).some((set) => set.has(recipeIdStr));
      const isBoost =
        curatedLists.boostGlobal.has(recipeIdStr) ||
        Object.values(curatedLists.boostByCategory).some((set) => set.has(recipeIdStr));
      const annotatedRecipe = {
        ...signedRecipe,
        is_coach_curated: curatedLists.allCuratedRecipeIds.has(recipeIdStr),
        curated_mode: isRestrict ? ("restrict" as const) : isBoost ? ("boost" as const) : null,
      };
      return new Response(
        JSON.stringify({ data: annotatedRecipe, recipe: annotatedRecipe }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let combined = await fetchLocalUnifiedRecipes(supabase, body, userId, dietaryContext).catch(() => []);

    if (body.action === "fetch_deck" && userId) {
      const [swipesRes, prefsRes] = await Promise.all([
        supabase.from("swipes").select("recipe_id").eq("user_id", userId),
        supabase.from("user_preferences").select("liked_recipe_ids, disliked_recipe_ids").eq("user_id", userId).maybeSingle(),
      ]);
      const swipedSet = new Set<string>();
      for (const s of swipesRes.data || []) swipedSet.add(String(s.recipe_id));
      for (const id of prefsRes.data?.liked_recipe_ids || []) swipedSet.add(String(id));
      for (const id of prefsRes.data?.disliked_recipe_ids || []) swipedSet.add(String(id));
      if (Array.isArray(body.excludeIds)) {
        for (const id of body.excludeIds) swipedSet.add(String(id));
      }

      const seen = new Set<string>();
      combined = combined.filter((r: any) => {
        const idStr = String(r.id);
        if (seen.has(idStr)) return false;
        seen.add(idStr);
        if (r.user_id && r.user_id === userId) return false;
        if (swipedSet.has(idStr)) return false;
        return true;
      });
    }

    const mergedRecipes =
      body.action === "fetch_deck"
        ? seedDeckOrder(combined, userId).slice(0, Math.min(Math.max(body.limit ?? 30, 1), 150))
        : shuffleArray(combined);

    const signedMerged = await signPrivateRecipeImages(supabase, mergedRecipes, userId);

    return new Response(
      JSON.stringify({
        data: signedMerged,
        recipes: signedMerged,
        count: signedMerged.length,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  } catch (err) {
    console.error("[get-recipes] Unexpected error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  }
});