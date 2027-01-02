import AsyncStorage from "@react-native-async-storage/async-storage";
import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import { supabase } from "../lib/supabase";
import { LookAlikeDictionary, Recipe, UnifiedRecipe, UserPreferences } from "../types/database";
import { loadBookmarkedRecipes } from "./bookmarkService";
import { getOfflineReadCache, setOfflineReadCache } from "./offlineStore";
import { isNetworkOrTimeoutError } from "./offlineSyncEngine";

const PREFERENCES_STORAGE_PREFIX = "@user_recipe_preferences_v1_";
const RECIPE_CACHE_PREFIX = "@recipe_cache_";
const RECIPE_CACHE_TTL_MS = 86_400_000; // 24 hours

function getPreferencesStorageKey(userId: string): string {
  return `${PREFERENCES_STORAGE_PREFIX}${userId}`;
}

export function getRecipeCacheKey(userId: string): string {
  return `${RECIPE_CACHE_PREFIX}${userId}`;
}

export async function getCachedRecipes(userId?: string | null): Promise<Recipe[] | null> {
  if (!userId) return null;
  try {
    const raw = await AsyncStorage.getItem(getRecipeCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { timestamp?: number; recipes?: Recipe[] };
    if (
      typeof parsed?.timestamp !== "number" ||
      !Array.isArray(parsed?.recipes) ||
      Date.now() > parsed.timestamp + RECIPE_CACHE_TTL_MS
    ) {
      return null;
    }
    return parsed.recipes;
  } catch {
    return null;
  }
}

export async function setCachedRecipes(
  userId: string | null | undefined,
  recipes: Recipe[]
): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(
      getRecipeCacheKey(userId),
      JSON.stringify({ timestamp: Date.now(), recipes })
    );
  } catch (err) {
    console.warn("[recipeService] Failed to write recipe cache:", err);
  }
}

export async function invalidateRecipeCache(userId?: string | null): Promise<void> {
  if (!userId) return;
  try {
    await AsyncStorage.removeItem(getRecipeCacheKey(userId));
  } catch (err) {
    console.warn("[recipeService] Failed to invalidate recipe cache:", err);
  }
}

const UNFILTERED_VOCAB_PREFIX = "@unfiltered_catalog_vocab_v1_";

export async function fetchUnfilteredExclusionVocab(
  userId?: string | null
): Promise<Recipe[]> {
  if (!userId) return [];
  const cacheKey = `${UNFILTERED_VOCAB_PREFIX}${userId}`;
  try {
    const raw = await AsyncStorage.getItem(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { timestamp?: number; recipes?: Recipe[] };
      if (
        typeof parsed?.timestamp === "number" &&
        Array.isArray(parsed?.recipes) &&
        Date.now() <= parsed.timestamp + RECIPE_CACHE_TTL_MS &&
        parsed.recipes.length > 0
      ) {
        return parsed.recipes;
      }
    }
  } catch {
    // Cache read miss; continue to Edge Function
  }

  try {
    const headers = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("get-recipes", {
      body: { action: "fetch_exclusion_vocab" },
      ...(headers ? { headers } : {}),
    });
    if (error || !Array.isArray(data?.recipes)) {
      return [];
    }
    const normalized = data.recipes.map((r: any) => normalizeRecipe(r));
    if (normalized.length > 0) {
      await AsyncStorage.setItem(
        cacheKey,
        JSON.stringify({ timestamp: Date.now(), recipes: normalized })
      ).catch(() => {});
    }
    return normalized;
  } catch (err) {
    console.warn("[recipeService] fetchUnfilteredExclusionVocab error:", err);
    return [];
  }
}

export async function warmRecipeCache(
  userId: string | null | undefined,
  sortOptions?: RecipeSortOptions
): Promise<Recipe[]> {
  if (!userId) return [];
  try {
    const result = await fetchRecipesCatalog({
      page: 0,
      pageSize: 150,
      sortOptions,
    });
    if (!result.error && result.data.length > 0) {
      await setCachedRecipes(userId, result.data);
    }
    return result.data;
  } catch (err) {
    console.warn("[recipeService] Failed to warm recipe cache:", err);
    return [];
  }
}

const DEFAULT_PREFERENCES: UserPreferences = {
  liked_recipe_ids: [],
  disliked_recipe_ids: [],
  liked_tags: [],
  disliked_tags: [],
  liked_ingredients: [],
  disliked_ingredients: [],
  look_alike_dictionary: {
    preferredTags: [],
    preferredIngredients: [],
    dislikedTags: [],
    dislikedIngredients: [],
    avgCalories: 0,
    avgProtein: 0,
    totalSwiped: 0,
  },
};

export interface RecipeSortOptions {
  preferences?: UserPreferences | null;
  macroGoals?: {
    targetCalories?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFats?: number;
    mealsPerDay?: number;
  };
  dietaryPreferences?: string | string[] | null;
  hardExclusions?: string[] | null;
  isPro?: boolean;
  localHour?: number;
  strictDietaryFilter?: boolean;
  sortBy?: "recommended" | "fewest_ingredients" | "highest_protein" | "under_30_mins";
  varietySeed?: string;
  tieredVariety?: boolean;
}

export interface RecipeCatalogParams {
  query?: string | null;
  mealType?: string | null;
  protein?: string | null;
  sortBy?: "recommended" | "fewest_ingredients" | "highest_protein" | "under_30_mins";
  selectedTag?: string | null;
  under30Mins?: boolean;
  simplicitySort?: boolean;
  sortByProtein?: boolean;
  page?: number;
  pageSize?: number;
  sortOptions?: RecipeSortOptions;
}

export interface RecipeQueryResult {
  data: Recipe[];
  error: string | null;
  hasMore: boolean;
}

const RECIPE_COLUMNS =
  "id, slug, source, title, description, images, tags, meal_types, allergens, ingredients, ingredient_quantities, instructions, calories, protein, carbs, fats, saturated_fats, cholesterol, sodium, fiber, sugar, servings, cook_time, prep_time, total_time";

function parseJsonbArray(val: any): string[] {
  if (Array.isArray(val)) return val.map((v) => (typeof v === "string" ? v : JSON.stringify(v)));
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((v) => (typeof v === "string" ? v : JSON.stringify(v)));
      return [val];
    } catch {
      return val ? [val] : [];
    }
  }
  return [];
}

function cleanHttpsUrl(url: any): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return trimmed;
}

export function normalizeRecipe(item: any): Recipe {
  let images = parseJsonbArray(item?.images)
    .map(cleanHttpsUrl)
    .filter((u): u is string => Boolean(u));

  const directImg = cleanHttpsUrl(
    item?.image_url ||
    (typeof item?.recipe_image === "string" ? item.recipe_image : item?.recipe_image?.image_url)
  );

  if (images.length === 0 && directImg) {
    images.push(directImg);
  }

  const rawId = item?.id;
  const numId = Number(rawId);
  const safeId = !isNaN(numId) && String(numId) === String(rawId).trim() ? numId : String(rawId || "");

  return {
    id: safeId,
    slug: item?.slug ?? null,
    title: String(item?.title || item?.name || "Untitled Recipe"),
    name: String(item?.name || item?.title || "Untitled Recipe"),
    description: item?.description ?? null,
    source: item?.source || "macrostack_catalog",
    images,
    tags: parseJsonbArray(item?.tags),
    meal_types: parseJsonbArray(item?.meal_types),
    allergens: parseJsonbArray(item?.allergens),
    ingredients: parseJsonbArray(item?.ingredients),
    ingredient_quantities: parseJsonbArray(item?.ingredient_quantities),
    instructions: parseJsonbArray(item?.instructions),
    calories: Number(item?.calories) || 0,
    protein: Number(item?.protein) || 0,
    carbs: Number(item?.carbs) || 0,
    fats: Number(item?.fats) || 0,
    saturated_fats: Number(item?.saturated_fats ?? item?.saturated_fat) || 0,
    cholesterol: Number(item?.cholesterol) || 0,
    sodium: Number(item?.sodium) || 0,
    fiber: Number(item?.fiber) || 0,
    sugar: Number(item?.sugar) || 0,
    servings: Number(item?.servings) || 1,
    cook_time: String(item?.cook_time || "0"),
    prep_time: String(item?.prep_time || "0"),
    total_time: String(item?.total_time || "0"),
    image_url: images[0] || directImg || undefined,
    user_id: item?.user_id ?? null,
    similarity: typeof item?.similarity === "number" ? item.similarity : undefined,
    is_coach_curated: Boolean(item?.is_coach_curated),
    curated_mode:
      item?.curated_mode === "boost" || item?.curated_mode === "restrict"
        ? item.curated_mode
        : null,
  };
}

async function checkUserIsPro(userId?: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data } = await supabase
      .from("profiles")
      .select("subscription_tier, is_pro")
      .eq("id", userId)
      .maybeSingle();
    return (
      data?.is_pro === true ||
      (data as any)?.subscription_tier === "pro" ||
      (data as any)?.subscription_tier === "athlete" ||
      (data as any)?.subscription_status === "pro" ||
      (data as any)?.subscription_status === "athlete"
    );
  } catch {
    return false;
  }
}

function getTimeOfDayBoostTags(hour: number): string[] {
  if (hour >= 5 && hour < 11) {
    return ["breakfast", "morning", "brunch", "pancake", "oatmeal", "egg", "smoothie"];
  }
  if (hour >= 11 && hour < 15) {
    return ["lunch", "salad", "sandwich", "wrap", "bowl", "quick"];
  }
  if (hour >= 15 && hour < 18) {
    return ["snack", "shake", "protein bar", "smoothie", "high-protein"];
  }
  if (hour >= 18 && hour < 23) {
    return ["dinner", "supper", "steak", "chicken", "salmon", "pasta", "beef"];
  }
  return ["late-night", "snack", "light", "casein"];
}
export const RESTRICTION_FORBIDDEN_TERMS: Record<string, string[]> = {
  vegetarian: [
    "chicken", "beef", "pork", "bacon", "turkey", "lamb", "veal", "steak",
    "ham", "fish", "salmon", "tuna", "shrimp", "prawn", "crab", "gelatin", "lard",
    "cod", "haddock", "mackerel", "anchovy", "sardine"
  ],
  vegan: [
    "chicken", "beef", "pork", "bacon", "turkey", "lamb", "veal", "steak",
    "ham", "fish", "salmon", "tuna", "shrimp", "prawn", "crab", "egg", "eggs",
    "milk", "cheese", "butter", "yogurt", "yoghurt", "whey", "honey", "cream",
    "dairy", "gelatin", "lard", "halloumi", "feta", "mozzarella", "cheddar",
    "parmesan", "ghee", "skyr", "mayo", "mayonnaise"
  ],
  pescatarian: [
    "chicken", "beef", "pork", "bacon", "turkey", "lamb", "veal", "steak", "ham", "lard"
  ],
  halal: [
    "pork", "bacon", "ham", "lard", "swine", "prosciutto", "pancetta", "pepperoni", "alcohol", "wine", "beer"
  ],
  kosher: [
    "pork", "bacon", "ham", "lard", "swine", "shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel", "oyster", "scallop"
  ],
  "dairy-free": [
    "milk", "cheese", "butter", "yogurt", "yoghurt", "cream", "whey", "casein",
    "lactose", "halloumi", "feta", "mozzarella", "cheddar", "parmesan", "ricotta",
    "paneer", "ghee", "skyr", "kefir", "mascarpone", "creme fraiche", "buttermilk"
  ],
  "gluten-free": [
    "flour", "wheat", "bread", "pasta", "barley", "rye", "couscous", "soy sauce",
    "sourdough", "wrap", "tortilla", "noodles", "pitta", "pita", "ciabatta",
    "brioche", "bagel", "crouton", "breadcrumb", "panko", "seitan", "orzo",
    "bulgur", "spelt", "semolina"
  ],
  "nut-free": [
    "peanut", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut",
    "macadamia", "brazil nut", "pine nut", "chestnut", "praline", "marzipan",
    "satay", "nut butter", "almond milk"
  ],
  "egg-free": [
    "egg", "eggs", "mayonnaise", "mayo", "aioli", "meringue", "omelette",
    "frittata", "quiche"
  ],
  "fish & shellfish-free": [
    "fish", "salmon", "tuna", "cod", "haddock", "mackerel", "sardine", "anchovy",
    "trout", "sea bass", "seabass", "pollock", "plaice", "halibut", "hake",
    "shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel",
    "oyster", "scallop", "squid", "calamari", "octopus", "crayfish",
    "langoustine", "fish sauce", "worcestershire"
  ],
  "shellfish-free": [
    "shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel", "oyster", "scallop"
  ],
  "soy-free": [
    "soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "teriyaki", "soy sauce"
  ],
};


/**
 * Calculates preference weight for any recipe.
 * Factors in dietary restrictions (penalty or bonus), favorite & disliked ingredients,
 * liked & disliked tags, macro goal alignment (calories & protein per meal),
 * Pro chrono-nutrition (time of day), and swipe history (look-alike calibration).
 */
export function calculateRecipeWeight(
  recipe: Recipe | UnifiedRecipe,
  options: RecipeSortOptions = {}
): number {
  let score = 0;
  const prefs = options.preferences;
  const dict = prefs?.look_alike_dictionary;

  const recipeTags = (recipe.tags || []).map((t) => String(t).toLowerCase());
  const recipeIngs = (recipe.ingredients || []).map((i) => String(i).toLowerCase());

  // 1. Dietary Restrictions & Allergen Enforcement (Heaviest Weight / Disqualification)
  const restrictionTokens: string[] = [];
  if (typeof options.dietaryPreferences === "string") {
    restrictionTokens.push(
      ...options.dietaryPreferences
        .toLowerCase()
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  } else if (Array.isArray(options.dietaryPreferences)) {
    restrictionTokens.push(
      ...options.dietaryPreferences.map((s) => String(s).toLowerCase().trim())
    );
  }
  if (Array.isArray(prefs?.dietary_restrictions)) {
    restrictionTokens.push(
      ...prefs.dietary_restrictions.map((s) => String(s).toLowerCase().trim())
    );
  }

  for (const token of restrictionTokens) {
    for (const [key, forbiddenList] of Object.entries(RESTRICTION_FORBIDDEN_TERMS)) {
      if (token.includes(key) || key.includes(token)) {
        const hasViolation = forbiddenList.some((term) =>
          recipeIngs.some((ing) => ing.includes(term)) ||
          recipeTags.some((tag) => tag.includes(term))
        );
        if (hasViolation) {
          score -= 2000;
        } else if (recipeTags.some((tag) => tag.includes(key))) {
          score += 25;
        }
      }
    }
  }

  // 2. Favorite & Preferred Ingredients (+5 per match, -10 for disliked)
  const favoriteIngs = [
    ...(prefs?.favorite_ingredients || []),
    ...(prefs?.liked_ingredients || []),
    ...(dict?.preferredIngredients || []),
  ].map((i) => String(i).toLowerCase());

  const dislikedIngs = [
    ...(prefs?.disliked_ingredients || []),
    ...(dict?.dislikedIngredients || []),
  ].map((i) => String(i).toLowerCase());

  for (const ing of recipeIngs) {
    if (favoriteIngs.some((fav) => ing.includes(fav) || fav.includes(ing))) {
      score += 5;
    }
    if (dislikedIngs.some((dis) => ing.includes(dis) || dis.includes(ing))) {
      score -= 10;
    }
  }

  // 3. Liked & Disliked Tags (+4 per match, -8 for disliked)
  const preferredTags = [
    ...(prefs?.liked_tags || []),
    ...(dict?.preferredTags || []),
  ].map((t) => String(t).toLowerCase());

  const dislikedTags = [
    ...(prefs?.disliked_tags || []),
    ...(dict?.dislikedTags || []),
  ].map((t) => String(t).toLowerCase());

  for (const t of recipeTags) {
    if (preferredTags.some((pt) => pt === t || t.includes(pt))) score += 4;
    if (dislikedTags.some((dt) => dt === t || t.includes(dt))) score -= 8;
  }

  // 4. Macro Goals Alignment
  const targetCals = options.macroGoals?.targetCalories;
  const targetProt = options.macroGoals?.targetProtein;
  const mealsPerDay = options.macroGoals?.mealsPerDay || 3;

  if (targetCals && targetCals > 0) {
    const mealTargetCals = Math.round(targetCals / mealsPerDay);
    const calDiffRatio = Math.abs((recipe.calories || 0) - mealTargetCals) / mealTargetCals;
    if (calDiffRatio <= 0.15) {
      score += 20;
    } else if (calDiffRatio <= 0.30) {
      score += 10;
    } else if (calDiffRatio > 0.50) {
      score -= 15;
    }
  }

  if (targetProt && targetProt > 0) {
    const mealTargetProt = Math.round(targetProt / mealsPerDay);
    const protVal = recipe.protein || 0;
    if (protVal >= mealTargetProt * 0.9) {
      score += 20;
    } else if (protVal >= mealTargetProt * 0.7) {
      score += 10;
    } else if (protVal < mealTargetProt * 0.4) {
      score -= 15;
    }

    // Protein-density guardrail for tight calorie / high-protein targets
    if (targetCals && targetCals > 0) {
      const targetProtDensity = (targetProt * 4) / targetCals;
      const recipeCals = Math.max(1, recipe.calories || 0);
      const recipeProtDensity = (protVal * 4) / recipeCals;
      const mealTargetCals = Math.round(targetCals / mealsPerDay);

      if (targetProtDensity >= 0.25 || targetCals <= 2000) {
        if (recipeProtDensity >= 0.30) {
          score += 25;
        } else if (recipeProtDensity >= 0.22) {
          score += 10;
        } else if (recipeProtDensity < 0.15 && recipeCals > mealTargetCals * 1.1) {
          score -= 45;
        }
      }
    }
  }

  // 5. Look-Alike Swipe Calibration (Historic likes)
  if (dict && (dict.totalSwiped || 0) >= 3) {
    if (dict.avgCalories > 0) {
      const calProx = Math.abs((recipe.calories || 0) - dict.avgCalories) / dict.avgCalories;
      if (calProx <= 0.20) score += 10;
    }
    if (dict.avgProtein > 0) {
      const protProx = Math.abs((recipe.protein || 0) - dict.avgProtein) / dict.avgProtein;
      if (protProx <= 0.20) score += 10;
    }
  }

  // 6. Pro Chrono-Nutrition (Time of day matching)
  if (options.isPro) {
    const hour = options.localHour ?? new Date().getHours();
    const boostTags = getTimeOfDayBoostTags(hour);
    for (const bt of boostTags) {
      if (recipeTags.some((rt) => rt.includes(bt))) {
        score += 18;
      }
    }
  }

  return score;
}

function extractPreferenceTokens(
  dietaryPreferences?: string | string[] | null,
  prefsRestrictions?: string[] | null
): string[] {
  const tokens: string[] = [];
  if (typeof dietaryPreferences === "string") {
    tokens.push(
      ...dietaryPreferences
        .toLowerCase()
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  } else if (Array.isArray(dietaryPreferences)) {
    tokens.push(...dietaryPreferences.map((s) => String(s).toLowerCase().trim()).filter(Boolean));
  }
  if (Array.isArray(prefsRestrictions)) {
    tokens.push(...prefsRestrictions.map((s) => String(s).toLowerCase().trim()).filter(Boolean));
  }
  return Array.from(new Set(tokens));
}

function extractExclusionTokens(hardExclusions?: string[] | null): string[] {
  if (!Array.isArray(hardExclusions)) return [];
  return Array.from(
    new Set(hardExclusions.map((s) => String(s).toLowerCase().trim()).filter(Boolean))
  );
}

const CLIENT_EXCLUSION_SYNONYMS: Record<string, string[]> = {
  oat: ["oat", "oats", "oatmeal", "porridge", "granola", "muesli", "flapjack"],
  oats: ["oat", "oats", "oatmeal", "porridge", "granola", "muesli", "flapjack"],
  porridge: ["porridge", "oat", "oats", "oatmeal"],
  almond: ["almond", "almonds", "marzipan", "frangipane", "almond milk", "almond butter"],
  almonds: ["almond", "almonds", "marzipan", "frangipane", "almond milk", "almond butter"],
  peanut: ["peanut", "peanuts", "peanut butter", "satay", "groundnut"],
  peanuts: ["peanut", "peanuts", "peanut butter", "satay", "groundnut"],
  nut: ["nut", "nuts", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "peanut", "marzipan", "praline"],
  nuts: ["nut", "nuts", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "peanut", "marzipan", "praline"],
  dairy: ["milk", "cheese", "butter", "yogurt", "yoghurt", "cream", "whey", "casein", "lactose", "halloumi", "feta", "mozzarella", "cheddar", "parmesan", "ghee", "skyr"],
  milk: ["milk", "cream", "butter", "cheese", "yogurt", "yoghurt", "whey", "casein"],
  egg: ["egg", "eggs", "mayonnaise", "mayo", "aioli", "meringue", "omelette", "frittata"],
  eggs: ["egg", "eggs", "mayonnaise", "mayo", "aioli", "meringue", "omelette", "frittata"],
  soy: ["soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "teriyaki"],
  soya: ["soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "teriyaki"],
  gluten: ["wheat", "flour", "bread", "pasta", "barley", "rye", "couscous", "noodles", "wrap", "tortilla", "pitta", "pita", "seitan", "orzo", "spelt"],
  wheat: ["wheat", "flour", "bread", "pasta", "couscous", "noodles", "seitan", "semolina", "spelt"],
  shellfish: ["shellfish", "shrimp", "prawn", "prawns", "crab", "lobster", "clam", "mussel", "oyster", "scallop", "squid", "calamari"],
  prawn: ["prawn", "prawns", "shrimp", "shellfish"],
  prawns: ["prawn", "prawns", "shrimp", "shellfish"],
  sesame: ["sesame", "tahini"],
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripTermFreeLabel(text: string, term: string): string {
  const escaped = escapeRegExp(term);
  return text
    .replace(new RegExp(`\\b${escaped}\\s*-\\s*free\\b`, "gi"), " ")
    .replace(new RegExp(`\\b${escaped}\\s+free\\b`, "gi"), " ");
}

function expandExclusionVariants(rawTerm: string): string[] {
  const base = rawTerm.toLowerCase().trim();
  if (!base) return [];
  const variants = new Set<string>([base]);
  const addStem = (w: string) => {
    if (w.length < 3) return;
    variants.add(w);
    if (w.endsWith("ies") && w.length > 4) {
      variants.add(w.slice(0, -3) + "y");
    } else if (w.endsWith("es") && w.length > 4) {
      variants.add(w.slice(0, -2));
    } else if (w.endsWith("s") && w.length > 3) {
      variants.add(w.slice(0, -1));
    } else {
      variants.add(`${w}s`);
    }
  };
  addStem(base);
  for (const v of Array.from(variants)) {
    const syns = CLIENT_EXCLUSION_SYNONYMS[v];
    if (syns) {
      for (const s of syns) addStem(s);
    }
  }
  return Array.from(variants).filter(Boolean);
}

export function passesHardDietaryFilter(
  recipe: Recipe | UnifiedRecipe,
  dietaryPreferences?: string | string[] | null,
  hardExclusions?: string[] | null,
  prefsRestrictions?: string[] | null
): boolean {
  const prefTokens = extractPreferenceTokens(dietaryPreferences, prefsRestrictions);
  const exclTokens = extractExclusionTokens(hardExclusions);
  if (prefTokens.length === 0 && exclTokens.length === 0) return true;

  const recipeAllergens = (recipe.allergens || []).map((a) => String(a).toLowerCase());
  const recipeIngs = (recipe.ingredients || []).map((i) => String(i).toLowerCase());
  const recipeTitle = String(recipe.title || recipe.name || "").toLowerCase();

  const matchesTerm = (term: string): boolean => {
    const t = term.toLowerCase().trim();
    if (!t) return false;
    if (recipeAllergens.some((a) => a.includes(t) || t.includes(a))) return true;
    if (recipeIngs.some((ing) => ing.includes(t))) return true;
    // Strip only <matched_term>-free / <matched_term> free before checking title
    const cleanedTitle = stripTermFreeLabel(recipeTitle, t);
    if (cleanedTitle.includes(t)) return true;
    return false;
  };

  const matchesTermOrVariants = (rawTerm: string): boolean => {
    return expandExclusionVariants(rawTerm).some(matchesTerm);
  };

  for (const token of prefTokens) {
    const exactList = RESTRICTION_FORBIDDEN_TERMS[token];
    if (exactList) {
      if (exactList.some(matchesTerm)) return false;
      continue;
    }

    let matchedKnownKey = false;
    for (const [key, forbiddenList] of Object.entries(RESTRICTION_FORBIDDEN_TERMS)) {
      if (token.includes(key)) {
        matchedKnownKey = true;
        if (forbiddenList.some(matchesTerm)) return false;
      }
    }
    if (!matchedKnownKey) {
      if (matchesTermOrVariants(token)) return false;
    }
  }

  for (const excl of exclTokens) {
    if (matchesTermOrVariants(excl)) return false;
  }

  return true;
}

const PROTEIN_SYNONYMS: Record<string, string[]> = {
  chicken: ["chicken", "poultry"],
  beef: ["beef", "steak", "mince", "sirloin", "ribeye", "brisket"],
  fish: [
    "fish",
    "salmon",
    "tuna",
    "cod",
    "haddock",
    "prawn",
    "shrimp",
    "mackerel",
    "trout",
    "sea bass",
    "seabass",
    "seafood",
    "halibut",
  ],
  "plant-based": [
    "plant-based",
    "plant based",
    "vegan",
    "vegetarian",
    "tofu",
    "tempeh",
    "lentil",
    "chickpea",
    "black bean",
    "kidney bean",
    "edamame",
    "seitan",
  ],
};

function parseRecipeMinutes(r: Recipe | UnifiedRecipe): number {
  const raw = String((r as any).total_time || r.prep_time || "0");
  const match = raw.match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
}

function normalizeMealTypeToken(val: string): string {
  const clean = val.toLowerCase().trim();
  if (clean === "snacks") return "snack";
  if (clean === "breakfasts") return "breakfast";
  if (clean === "lunches") return "lunch";
  if (clean === "dinners") return "dinner";
  return clean;
}

export function matchesRecipeFilter(
  recipe: Recipe | UnifiedRecipe,
  filter: {
    mealType?: string | null;
    protein?: string | null;
    selectedTag?: string | null;
    sortBy?: string;
    under30Mins?: boolean;
  }
): boolean {
  const tags = (recipe.tags || []).map((t) => String(t).toLowerCase());
  const mealTypes = (recipe.meal_types || []).map((m) => String(m).toLowerCase());
  const title = String(recipe.title || (recipe as any).name || "").toLowerCase();
  const ings = (recipe.ingredients || []).map((i) => String(i).toLowerCase());

  if (filter.mealType) {
    const mt = normalizeMealTypeToken(filter.mealType);
    const hasMeal =
      mealTypes.some((m) => {
        const nm = normalizeMealTypeToken(m);
        return nm === mt || nm.includes(mt) || mt.includes(nm);
      }) ||
      tags.some((t) => normalizeMealTypeToken(t) === mt || t.includes(mt)) ||
      title.includes(mt);
    if (!hasMeal) return false;
  }

  if (filter.protein) {
    const pk = filter.protein.toLowerCase().trim();
    const keywords = PROTEIN_SYNONYMS[pk] || [pk];
    const hasProtein = keywords.some(
      (kw) =>
        tags.some((t) => t.includes(kw)) ||
        title.includes(kw) ||
        ings.some((i) => i.includes(kw))
    );
    if (!hasProtein) return false;
  }

  if (filter.selectedTag) {
    const st = filter.selectedTag.toLowerCase().trim();
    const hasTag =
      tags.some((t) => t.includes(st)) ||
      title.includes(st) ||
      ings.some((i) => i.includes(st));
    if (!hasTag) return false;
  }

  if (filter.sortBy === "under_30_mins" || filter.under30Mins) {
    const mins = parseRecipeMinutes(recipe);
    if (mins > 30) return false;
  }

  return true;
}

function deterministicSeedRank(seed: string, recipeId: string | number): number {
  const input = `${seed}:${String(recipeId)}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Sorts and filters an array of recipes based on user preferences and constraints.
 */
export function sortAndFilterRecipesByPreferences<T extends Recipe | UnifiedRecipe>(
  recipes: T[],
  options: RecipeSortOptions = {}
): T[] {
  if (!recipes || recipes.length === 0) return [];

  let eligible = recipes;
  if (options.strictDietaryFilter) {
    eligible = recipes.filter((recipe) =>
      passesHardDietaryFilter(
        recipe,
        options.dietaryPreferences,
        options.hardExclusions,
        options.preferences?.dietary_restrictions
      )
    );
  }

  const scored = eligible.map((recipe) => {
    const weightScore = calculateRecipeWeight(recipe, options);
    const hasSimilarity =
      typeof recipe.similarity === "number" && Number.isFinite(recipe.similarity) && recipe.similarity > 0;
    // Normalise heuristic weight (-60..+90) to 0..100 and blend with vector similarity when available
    const weightPct = Math.max(0, Math.min(100, Math.round(((weightScore + 60) / 150) * 100)));
    const simPct = hasSimilarity
      ? Math.max(0, Math.min(100, Math.round((recipe.similarity as number) * 100)))
      : weightPct;
    const matchScore = hasSimilarity
      ? Math.max(1, Math.min(99, Math.round(simPct * 0.6 + weightPct * 0.4)))
      : Math.max(1, Math.min(99, weightPct));

    return {
      recipe: {
        ...recipe,
        matchScore,
        similarity: hasSimilarity ? matchScore / 100 : recipe.similarity,
      } as T,
      score: matchScore,
      sortScore: matchScore + (recipe.is_coach_curated ? 8 : 0),
      weightScore,
    };
  });

  if (options.sortBy === "fewest_ingredients") {
    scored.sort((a, b) => {
      const aCount = a.recipe.ingredients?.length ?? 999;
      const bCount = b.recipe.ingredients?.length ?? 999;
      if (aCount !== bCount) return aCount - bCount;
      if (b.score !== a.score) return b.score - a.score;
      return String(a.recipe.id).localeCompare(String(b.recipe.id));
    });
  } else if (options.sortBy === "highest_protein") {
    scored.sort((a, b) => {
      const aProt = Number(a.recipe.protein) || 0;
      const bProt = Number(b.recipe.protein) || 0;
      if (bProt !== aProt) return bProt - aProt;
      if (b.score !== a.score) return b.score - a.score;
      return String(a.recipe.id).localeCompare(String(b.recipe.id));
    });
  } else if (options.tieredVariety && options.varietySeed) {
    const seed = options.varietySeed;
    scored.sort((a, b) => {
      const aTier = Math.floor(a.score / 10);
      const bTier = Math.floor(b.score / 10);
      if (bTier !== aTier) return bTier - aTier;
      const aRank = deterministicSeedRank(seed, a.recipe.id);
      const bRank = deterministicSeedRank(seed, b.recipe.id);
      if (aRank !== bRank) return aRank - bRank;
      return String(a.recipe.id).localeCompare(String(b.recipe.id));
    });
  } else {
    scored.sort((a, b) => {
      if (b.sortScore !== a.sortScore) return b.sortScore - a.sortScore;
      if (b.score !== a.score) return b.score - a.score;
      if (b.weightScore !== a.weightScore) return b.weightScore - a.weightScore;
      return String(a.recipe.id).localeCompare(String(b.recipe.id));
    });
  }

  return scored.map((item) => item.recipe);
}

async function getAuthHeaders(): Promise<Record<string, string> | undefined> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
  } catch {
    // Fallback to default client headers
  }
  return undefined;
}

/**
 * Recipe Catalog retrieval through the unified 'get-recipes' Edge Function.
 * Serves MacroStack catalog and approved/owned recipes from Supabase.
 * Eliminates direct client-side querying against local database tables.
 */
export async function fetchRecipesCatalog({
  query = null,
  mealType = null,
  protein = null,
  sortBy = "recommended",
  selectedTag = null,
  under30Mins = false,
  simplicitySort = false,
  sortByProtein = false,
  page = 0,
  pageSize = 40,
  sortOptions,
}: RecipeCatalogParams): Promise<RecipeQueryResult> {
  const resolvedSortBy =
    sortBy !== "recommended"
      ? sortBy
      : simplicitySort
      ? "fewest_ingredients"
      : sortByProtein
      ? "highest_protein"
      : under30Mins
      ? "under_30_mins"
      : "recommended";

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      return {
        data: [],
        error: null,
        hasMore: false,
      };
    }

    const { data: edgeData, error: edgeError } = await supabase.functions.invoke(
      "get-recipes",
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        body: {
          action: "fetch_catalog",
          page: page + 1,
          limit: pageSize,
          pageSize,
          query,
          mealType,
          protein,
          sortBy: resolvedSortBy,
          selectedTag,
          under30Mins: under30Mins || resolvedSortBy === "under_30_mins",
          simplicitySort: simplicitySort || resolvedSortBy === "fewest_ingredients",
          sortByProtein: sortByProtein || resolvedSortBy === "highest_protein",
        },
      }
    );

    if (edgeError) {
      console.error("[recipeService] 'get-recipes' catalog error:", edgeError);
      const status = (edgeError as any).context?.status ?? (edgeError as any).status;
      if (status === 401) {
        return {
          data: [],
          error: null,
          hasMore: false,
        };
      }
      const is429 =
        status === 429 ||
        edgeError.message?.includes("429") ||
        edgeError.message?.toLowerCase().includes("too many requests");
      return {
        data: [],
        error: is429
          ? "429 Too Many Requests"
          : "Could not load recipes right now. Pull down to try again.",
        hasMore: false,
      };
    }

    const rawList = edgeData?.data || edgeData?.recipes || [];
    let recipes: Recipe[] = rawList.map(normalizeRecipe);

    // Ensure combinable AND filtering on client as well
    if (mealType || protein || selectedTag || under30Mins || resolvedSortBy === "under_30_mins") {
      recipes = recipes.filter((r) =>
        matchesRecipeFilter(r, {
          mealType,
          protein,
          selectedTag,
          under30Mins,
          sortBy: resolvedSortBy,
        })
      );
    }

    // Apply preference-driven sorting & filtering if options provided
    if (sortOptions) {
      recipes = sortAndFilterRecipesByPreferences(recipes, {
        ...sortOptions,
        sortBy: resolvedSortBy,
      });
    }

    const hasMore = rawList.length >= pageSize;

    return {
      data: recipes,
      error: null,
      hasMore,
    };
  } catch (err: any) {
    console.error("[recipeService] fetchRecipesCatalog exception:", err);
    const status = err?.context?.status ?? err?.status;
    if (status === 401) {
      return {
        data: [],
        error: null,
        hasMore: false,
      };
    }
    const is429 =
      status === 429 ||
      err?.message?.includes("429") ||
      err?.message?.toLowerCase().includes("too many requests");
    return {
      data: [],
      error: is429
        ? "429 Too Many Requests"
        : "Could not load recipes right now. Pull down to try again.",
      hasMore: false,
    };
  }
}

const RECIPE_SNAPSHOT_CACHE_KEY = "recipe_snapshots";
const MAX_RECIPE_SNAPSHOTS = 150;

function isExpiringSignedImageUrl(url?: string | null): boolean {
  if (typeof url !== "string") return false;
  const lower = url.toLowerCase();
  return lower.includes("/object/sign/") || lower.includes("token=");
}

function stripExpiringSignedImageUrls(recipe: Recipe): Recipe {
  const safeImages = Array.isArray(recipe.images)
    ? recipe.images.filter((u) => !isExpiringSignedImageUrl(u))
    : [];
  const safeImageUrl =
    recipe.image_url && !isExpiringSignedImageUrl(recipe.image_url)
      ? recipe.image_url
      : safeImages[0];
  return {
    ...recipe,
    images: safeImages,
    image_url: safeImageUrl,
  };
}

export async function saveOfflineRecipeSnapshot(
  userId: string | null | undefined,
  recipe: Recipe | null | undefined
): Promise<void> {
  if (!userId || !recipe || recipe.id === undefined || recipe.id === null) return;
  try {
    const clean = stripExpiringSignedImageUrls(recipe);
    const existing =
      (await getOfflineReadCache<Recipe[]>(userId, RECIPE_SNAPSHOT_CACHE_KEY)) ?? [];
    const targetId = String(clean.id);
    const next = [
      clean,
      ...existing.filter((r) => String(r.id) !== targetId),
    ].slice(0, MAX_RECIPE_SNAPSHOTS);
    await setOfflineReadCache(userId, RECIPE_SNAPSHOT_CACHE_KEY, next);
  } catch {
    // Non-blocking snapshot cache
  }
}

async function lookupOfflineRecipeFallback(
  id: string | number,
  userId?: string | null
): Promise<Recipe | null> {
  if (!userId) return null;
  const target = String(id).trim();
  if (!target) return null;
  const matches = (r: Recipe | null | undefined) =>
    Boolean(r && (String(r.id) === target || (r.slug && String(r.slug) === target)));

  try {
    const snapshots = await getOfflineReadCache<Recipe[]>(userId, RECIPE_SNAPSHOT_CACHE_KEY);
    const fromSnap = Array.isArray(snapshots) ? snapshots.find(matches) : undefined;
    if (fromSnap) return fromSnap;
  } catch {
    // Continue fallback chain
  }

  try {
    const cached = await getCachedRecipes(userId);
    const fromCatalog = Array.isArray(cached) ? cached.find(matches) : undefined;
    if (fromCatalog) return fromCatalog;
  } catch {
    // Continue fallback chain
  }

  try {
    const bookmarks = await loadBookmarkedRecipes(userId);
    const fromBookmarks = Array.isArray(bookmarks) ? bookmarks.find(matches) : undefined;
    if (fromBookmarks) return fromBookmarks;
  } catch {
    // End of fallback chain
  }

  return null;
}

/**
 * Fetches full details for a single recipe by its numeric ID or slug via the 'get-recipes' Edge Function.
 */
export async function fetchRecipeById(
  id: string | number,
  userId?: string | null
): Promise<Recipe | null> {
  if (await getIsDeviceOffline()) {
    return lookupOfflineRecipeFallback(id, userId);
  }

  try {
    const authHeaders = await getAuthHeaders();
    const { data, error } = await Promise.race([
      supabase.functions.invoke("get-recipes", {
        headers: authHeaders,
        body: {
          action: "get_recipe",
          id: String(id),
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("get_recipe timeout")), 6000)
      ),
    ]);

    if (error || !data) {
      if (error && isNetworkOrTimeoutError(error)) {
        return lookupOfflineRecipeFallback(id, userId);
      }
      console.error("[recipeService] fetchRecipeById error:", error);
      return lookupOfflineRecipeFallback(id, userId);
    }

    const item = data?.data || data?.recipe;
    if (!item) return lookupOfflineRecipeFallback(id, userId);
    const normalized = normalizeRecipe(item);
    if (userId) {
      void saveOfflineRecipeSnapshot(userId, normalized);
    }
    return normalized;
  } catch (err: unknown) {
    if (isNetworkOrTimeoutError(err)) {
      return lookupOfflineRecipeFallback(id, userId);
    }
    console.error("[recipeService] fetchRecipeById exception:", err);
    return lookupOfflineRecipeFallback(id, userId);
  }
}


/**
 * Fetch a deck of recipes for the Tinder-style Swipe Protocol via the 'get-recipes' Edge Function.
 * Direct database calls to supabase.from('recipes') are completely eliminated.
 */
export async function fetchSwipeDeck(
  limit: number = 30,
  targets?: {
    targetCalories?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFats?: number;
    mealsPerDay?: number;
  },
  sortOptions?: RecipeSortOptions,
  excludeIds?: (string | number)[]
): Promise<UnifiedRecipe[]> {
  try {
    // Normalise daily macro targets into single-meal target bounds for accurate recipe matching
    const mealsPerDay = Math.max(1, targets?.mealsPerDay || 3);
    const mealPayload = targets
      ? {
          targetCalories: targets.targetCalories
            ? Math.round(targets.targetCalories / mealsPerDay)
            : undefined,
          targetProtein: targets.targetProtein
            ? Math.round(targets.targetProtein / mealsPerDay)
            : undefined,
          targetCarbs: targets.targetCarbs
            ? Math.round(targets.targetCarbs / mealsPerDay)
            : undefined,
          targetFats: targets.targetFats
            ? Math.round(targets.targetFats / mealsPerDay)
            : undefined,
          mealsPerDay,
          tolerance: 0.35,
        }
      : {};

    const authHeaders = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("get-recipes", {
      headers: authHeaders,
      body: {
        action: "fetch_deck",
        limit,
        ...(excludeIds && excludeIds.length > 0 ? { excludeIds } : {}),
        ...mealPayload,
      },
    });

    if (error) {
      console.error("[recipeService] 'get-recipes' Edge Function error:", error);
      return [];
    }

    let deck: UnifiedRecipe[] = [];
    if (Array.isArray(data?.data)) {
      deck = data.data as UnifiedRecipe[];
    } else if (Array.isArray(data)) {
      deck = data as UnifiedRecipe[];
    }

    if (sortOptions && deck.length > 0) {
      deck = sortAndFilterRecipesByPreferences(deck, sortOptions);
    }

    return deck;
  } catch (err) {
    console.error("[recipeService] fetchSwipeDeck unexpected exception:", err);
    return [];
  }
}

/**
 * Retrieve cached or synced User Preferences and Look-Alikes dictionary
 */
export async function getUserPreferences(userId?: string): Promise<UserPreferences> {
  try {
    let resolvedUserId = userId;
    if (!resolvedUserId) {
      const { data: sessionData } = await supabase.auth.getSession();
      resolvedUserId = sessionData?.session?.user?.id;
    }
    if (!resolvedUserId) {
      return DEFAULT_PREFERENCES;
    }

    const storageKey = getPreferencesStorageKey(resolvedUserId);
    const local = await AsyncStorage.getItem(storageKey);
    if (local) {
      return JSON.parse(local);
    }

    const { data } = await supabase
      .from("user_preferences")
      .select("*")
      .eq("user_id", resolvedUserId)
      .maybeSingle();

    if (data) {
      await AsyncStorage.setItem(storageKey, JSON.stringify(data));
      return data as unknown as UserPreferences;
    }

    return DEFAULT_PREFERENCES;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;

interface VectorSwipePayload {
  recipe_id: string | number;
  direction: 1 | -1;
}

let vectorSwipeQueue: VectorSwipePayload[] = [];
let vectorSwipeDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export function resetRecipeServiceMemory(): void {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (vectorSwipeDebounceTimer) {
    clearTimeout(vectorSwipeDebounceTimer);
    vectorSwipeDebounceTimer = null;
  }
  vectorSwipeQueue = [];
}

async function flushVectorSwipeQueue() {
  if (vectorSwipeQueue.length === 0) return;

  const batchedPayload = [...vectorSwipeQueue];
  vectorSwipeQueue = [];

  try {
    const { error } = await supabase.functions.invoke("sync-swipes", {
      body: batchedPayload,
    });

    if (error) {
      console.warn("[recipeService] sync-swipes error, requeueing:", error);
      vectorSwipeQueue = [...batchedPayload, ...vectorSwipeQueue];
    } else {
      console.log(`[recipeService] Successfully synced ${batchedPayload.length} swipes to vector engine.`);
    }
  } catch (err) {
    console.warn("[recipeService] sync-swipes exception, requeueing:", err);
    vectorSwipeQueue = [...batchedPayload, ...vectorSwipeQueue];
  }
}

function syncPreferencesToSupabase(prefs: UserPreferences) {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
  }

  syncDebounceTimer = setTimeout(async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (userId) {
        const lastSwipe = prefs.last_swipe_timestamp || new Date().toISOString();
        const tagWeights = prefs.preferred_tags || (prefs.look_alike_dictionary as any)?.tagScores || {};

        await supabase.from("user_preferences").upsert({
          user_id: userId,
          liked_recipe_ids: prefs.liked_recipe_ids.map(Number).filter((n) => !isNaN(n)),
          disliked_recipe_ids: prefs.disliked_recipe_ids.map(Number).filter((n) => !isNaN(n)),
          liked_tags: prefs.liked_tags,
          disliked_tags: prefs.disliked_tags,
          liked_ingredients: prefs.liked_ingredients,
          disliked_ingredients: prefs.disliked_ingredients,
          look_alike_dictionary: prefs.look_alike_dictionary as any,
          preferred_tags: tagWeights,
          last_swipe_timestamp: lastSwipe,
          updated_at: prefs.updated_at,
        });
      }
    } catch (err) {
      console.warn("[recipeService] Remote sync skipped:", err);
    }
  }, 1200);
}

/**
 * Record a Swipe Action (Right = Like, Left = Dislike)
 * Dynamically adapts the Look-Alikes dictionary via EMA and syncs to Supabase (debounced) & AsyncStorage.
 */
export async function recordRecipeSwipe(
  recipe: Recipe | UnifiedRecipe,
  action: "like" | "dislike"
): Promise<UserPreferences> {
  const current = await getUserPreferences();
  const numId = Number(recipe.id) || 0;

  const rawTags: string[] = Array.isArray(recipe.tags)
    ? recipe.tags
    : typeof (recipe.tags as any) === "string"
    ? [(recipe.tags as any)]
    : [];

  const rawIngs: string[] = Array.isArray(recipe.ingredients)
    ? recipe.ingredients
    : typeof (recipe.ingredients as any) === "string"
    ? (recipe.ingredients as any).split(",").map((s: string) => s.trim().toLowerCase())
    : [];

  const lookAlikes = calculateLookAlikes(
    current.look_alike_dictionary as any,
    recipe,
    action,
    rawTags,
    rawIngs
  );

  const nowIso = new Date().toISOString();
  const updated: UserPreferences = {
    ...current,
    liked_recipe_ids:
      action === "like"
        ? Array.from(new Set([...current.liked_recipe_ids, numId])).slice(-50)
        : current.liked_recipe_ids,
    disliked_recipe_ids:
      action === "dislike"
        ? Array.from(new Set([...current.disliked_recipe_ids, numId])).slice(-50)
        : current.disliked_recipe_ids,
    liked_tags: lookAlikes.preferredTags,
    disliked_tags: lookAlikes.dislikedTags,
    liked_ingredients: lookAlikes.preferredIngredients,
    disliked_ingredients: lookAlikes.dislikedIngredients,
    preferred_tags: (lookAlikes as any)?.tagScores || current.preferred_tags || {},
    last_swipe_timestamp: nowIso,
    look_alike_dictionary: lookAlikes,
    updated_at: nowIso,
  };

  const { data: sessionData } = await supabase.auth.getSession();
  const activeUserId = sessionData?.session?.user?.id;
  if (activeUserId) {
    await AsyncStorage.setItem(getPreferencesStorageKey(activeUserId), JSON.stringify(updated));
  }

  // Queue payload for Vector Edge Function (sync-swipes)
  const vectorPayload: VectorSwipePayload = {
    recipe_id: recipe.id,
    direction: action === "like" ? 1 : -1,
  };
  vectorSwipeQueue.push(vectorPayload);

  if (vectorSwipeDebounceTimer) {
    clearTimeout(vectorSwipeDebounceTimer);
  }
  vectorSwipeDebounceTimer = setTimeout(flushVectorSwipeQueue, 1200);

  // If local recipe with numeric ID, trigger RPC immediately for database-level engine training
  if (numId > 0) {
    (async () => {
      try {
        await supabase.rpc("record_swipe", {
          p_recipe_id: numId,
          p_action: action,
        });
      } catch (rpcErr) {
        console.warn("[recipeService] record_swipe RPC error (handled gracefully):", rpcErr);
      }
    })();
  }

  syncPreferencesToSupabase(updated);

  return updated;
}

export async function undoLastRecipeSwipe(
  recipe: Recipe | UnifiedRecipe,
  previousPrefs: UserPreferences | null
): Promise<{ undone: boolean; swipesToday: number | null; prefs: UserPreferences | null }> {
  const numId = Number(recipe.id) || 0;
  if (numId <= 0) {
    return { undone: false, swipesToday: null, prefs: null };
  }

  for (let i = vectorSwipeQueue.length - 1; i >= 0; i--) {
    if (String(vectorSwipeQueue[i].recipe_id) === String(recipe.id)) {
      vectorSwipeQueue.splice(i, 1);
      break;
    }
  }

  try {
    const { data, error } = await (supabase as any).rpc("undo_last_recipe_swipe", {
      p_recipe_id: numId,
    });
    if (error || !data?.undone) {
      return {
        undone: false,
        swipesToday: typeof data?.swipes_today === "number" ? data.swipes_today : null,
        prefs: null,
      };
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const activeUserId = sessionData?.session?.user?.id;
    if (activeUserId && previousPrefs) {
      await AsyncStorage.setItem(
        getPreferencesStorageKey(activeUserId),
        JSON.stringify(previousPrefs)
      );
      syncPreferencesToSupabase(previousPrefs);
    }

    return {
      undone: true,
      swipesToday: typeof data.swipes_today === "number" ? data.swipes_today : 0,
      prefs: previousPrefs,
    };
  } catch (err) {
    console.warn("[recipeService] undoLastRecipeSwipe error:", err);
    return { undone: false, swipesToday: null, prefs: null };
  }
}

/**
 * Fetch recommendation feed from Supabase RPC 'get_recipe_recommendations'.
 * Evaluates match_score based on user's weighted preferred_tags against recipe tags.
 */
export async function fetchRecommendedRecipes(limit: number = 20): Promise<Recipe[]> {
  try {
    const { data, error } = await supabase.rpc("get_recipe_recommendations", {
      p_limit: limit,
    });
    if (error) {
      console.warn("[recipeService] get_recipe_recommendations error:", error);
      return [];
    }
    return (Array.isArray(data) ? data : []).map(normalizeRecipe);
  } catch (err) {
    console.error("[recipeService] Exception fetching recommendations:", err);
    return [];
  }
}

/**
 * Register or update the user's Expo Push Token via single-owner RPC.
 */
export async function registerExpoPushToken(token: string): Promise<boolean> {
  try {
    const clean = token.trim();
    if (!clean) return false;
    const { error } = await supabase.rpc("claim_device_push_token" as any, {
      p_token: clean,
      p_platform: null,
    });

    if (error) {
      console.error("[recipeService] Error claiming push token:", error);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[recipeService] Exception registering push token:", err);
    return false;
  }
}

function calculateLookAlikes(
  currentDict: LookAlikeDictionary & {
    tagScores?: Record<string, number>;
    ingredientScores?: Record<string, number>;
  },
  recipe: Recipe | UnifiedRecipe,
  action: "like" | "dislike",
  tags: string[],
  ingredients: string[]
): LookAlikeDictionary {
  const total = (currentDict?.totalSwiped || 0) + 1;
  const isLike = action === "like";

  // 1. Recency-weighted Exponential Moving Average (EMA) for Macros
  const recipeCals = Number(recipe.calories) || 0;
  const recipeProt = Number(recipe.protein) || 0;
  let newAvgCals = currentDict?.avgCalories || 0;
  let newAvgProt = currentDict?.avgProtein || 0;

  if (isLike && recipeCals > 0) {
    if (newAvgCals === 0) {
      newAvgCals = recipeCals;
      newAvgProt = recipeProt;
    } else {
      // 30% weight to current swipe, 70% weight to decaying history
      newAvgCals = Math.round(newAvgCals * 0.7 + recipeCals * 0.3);
      newAvgProt = Math.round(newAvgProt * 0.7 + recipeProt * 0.3);
    }
  }

  // 2. Exponential Recency Decay for Tags (decay factor 0.88 per swipe)
  const tagScores: Record<string, number> = { ...(currentDict?.tagScores || {}) };
  for (const t of Object.keys(tagScores)) {
    tagScores[t] = tagScores[t] * 0.88;
    if (Math.abs(tagScores[t]) < 0.08) {
      delete tagScores[t];
    }
  }

  for (const t of tags) {
    const key = t.toLowerCase().trim();
    if (!key) continue;
    tagScores[key] = (tagScores[key] || 0) + (isLike ? 1.0 : -1.5);
  }

  // 3. Exponential Recency Decay for Ingredients
  const ingredientScores: Record<string, number> = { ...(currentDict?.ingredientScores || {}) };
  for (const i of Object.keys(ingredientScores)) {
    ingredientScores[i] = ingredientScores[i] * 0.88;
    if (Math.abs(ingredientScores[i]) < 0.08) {
      delete ingredientScores[i];
    }
  }

  for (const i of ingredients) {
    const key = i.toLowerCase().trim();
    if (!key) continue;
    ingredientScores[key] = (ingredientScores[key] || 0) + (isLike ? 1.0 : -1.5);
  }

  // Rank and extract preferred (>= 0.45) & disliked (<= -0.45)
  const sortedTags = Object.entries(tagScores).sort((a, b) => b[1] - a[1]);
  const preferredTags = sortedTags.filter(([, s]) => s >= 0.45).slice(0, 20).map(([t]) => t);
  const dislikedTags = sortedTags.filter(([, s]) => s <= -0.45).reverse().slice(0, 20).map(([t]) => t);

  const sortedIngs = Object.entries(ingredientScores).sort((a, b) => b[1] - a[1]);
  const preferredIngredients = sortedIngs.filter(([, s]) => s >= 0.45).slice(0, 30).map(([i]) => i);
  const dislikedIngredients = sortedIngs.filter(([, s]) => s <= -0.45).reverse().slice(0, 30).map(([i]) => i);

  return {
    preferredTags,
    preferredIngredients,
    dislikedTags,
    dislikedIngredients,
    avgCalories: newAvgCals,
    avgProtein: newAvgProt,
    totalSwiped: total,
    tagScores,
    ingredientScores,
  } as any;
}

export interface CustomRecipePayload {
  id?: number;
  title: string;
  description?: string | null;
  prep_time?: string;
  cook_time?: string;
  total_time?: string;
  ingredients: string[];
  ingredient_quantities?: string[];
  instructions: string[];
  tags?: string[];
  meal_types?: string[];
  allergens?: string[];
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  saturated_fats?: number;
  cholesterol?: number;
  sodium?: number;
  fiber?: number;
  sugar?: number;
  servings?: number;
  image_url?: string | null;
  images?: string[];
  has_valid_image?: boolean;
  image_type?: string | null;
}

export async function createCustomRecipe(
  recipe: CustomRecipePayload
): Promise<{ data: Recipe | null; error: string | null }> {
  try {
    const authHeaders = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("get-recipes", {
      headers: authHeaders,
      body: {
        action: "create_recipe",
        recipe,
      },
    });

    if (error || data?.error) {
      return {
        data: null,
        error: data?.error || "Could not save custom recipe right now.",
      };
    }

    const item = data?.data || data?.recipe;
    return { data: item ? normalizeRecipe(item) : null, error: null };
  } catch (err: any) {
    console.error("[recipeService] Exception creating custom recipe:", err);
    return { data: null, error: "Could not save custom recipe right now." };
  }
}

export async function updateRecipe(
  id: string | number,
  updates: {
    title?: string;
    prep_time?: string;
    cook_time?: string;
    total_time?: string;
    servings?: number;
    calories?: number;
    protein?: number;
    carbs?: number;
    fats?: number;
    ingredients?: string[];
    ingredient_quantities?: string[];
    instructions?: string[];
    tags?: string[];
    meal_types?: string[];
    image_url?: string | null;
  }
): Promise<{ data: Recipe | null; error: string | null }> {
  try {
    const authHeaders = await getAuthHeaders();
    const { data, error } = await supabase.functions.invoke("get-recipes", {
      headers: authHeaders,
      body: {
        action: "update_recipe",
        id: String(id),
        updates,
      },
    });

    if (error || data?.error) {
      console.error("[recipeService] Error updating recipe:", error || data?.error);
      return {
        data: null,
        error: data?.error || "Could not update recipe right now.",
      };
    }

    const item = data?.data || data?.recipe;
    return { data: item ? normalizeRecipe(item) : null, error: null };
  } catch (err: any) {
    console.error("[recipeService] Exception updating recipe:", err);
    return { data: null, error: "Could not update recipe right now." };
  }
}


