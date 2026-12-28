import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { enforceFeatureEntitlement } from "../_shared/aiGuard.ts";
import { passesServerDietaryFilter } from "../_shared/exclusions.ts";
import {
  BaseCategory,
  CuratedListResolution,
  capitalizeBaseCategory,
  getBoostSetForCategory,
  getRestrictSetForCategory,
  normalizeBaseCategory,
  resolveClientCuratedLists,
} from "../_shared/curatedLists.ts";

function enforceHttps(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return trimmed;
}

function roundHalf(n: number): number {
  return Math.max(0.5, Math.min(4, Math.round(n * 2) / 2));
}

function roundQuarter(n: number): number {
  return Math.max(0.5, Math.min(3, Math.round(n * 4) / 4));
}

function withinTolerance(value: number, target: number, tolerance = 0.1): boolean {
  if (target <= 0) return true;
  const ratio = value / target;
  return ratio >= 1 - tolerance && ratio <= 1 + tolerance;
}

function withinTenPercent(value: number, target: number): boolean {
  return withinTolerance(value, target, 0.1);
}

interface UserMealSlotRow {
  id: string;
  name: string;
  base_category: BaseCategory;
  calorie_share_pct: number;
  sort_order: number;
}

const DEFAULT_USER_MEAL_SLOTS: UserMealSlotRow[] = [
  { id: "default_breakfast", name: "Breakfast", base_category: "breakfast", calorie_share_pct: 25, sort_order: 0 },
  { id: "default_lunch", name: "Lunch", base_category: "lunch", calorie_share_pct: 35, sort_order: 1 },
  { id: "default_dinner", name: "Dinner", base_category: "dinner", calorie_share_pct: 30, sort_order: 2 },
  { id: "default_snack", name: "Snack", base_category: "snack", calorie_share_pct: 10, sort_order: 3 },
];

function recipeMatchesCategory(recipe: any, category: BaseCategory | null): boolean {
  if (!category) return true;
  const mealTypes = Array.isArray(recipe?.meal_types)
    ? recipe.meal_types.map((m: unknown) => String(m).trim().toLowerCase())
    : [];
  const tags = Array.isArray(recipe?.tags)
    ? recipe.tags.map((t: unknown) => String(t).trim().toLowerCase())
    : [];
  return mealTypes.some((m: string) => m.includes(category)) || tags.some((t: string) => t.includes(category));
}

function isRecipeVisibleForUser(
  recipe: any,
  targetUserId: string,
  curatedIds?: Set<string>
): boolean {
  if (recipe?.source === "fatsecret_cache") return false;
  if (recipe?.source === "macrostack_catalog" && recipe?.has_valid_image === true) return true;
  if (recipe?.is_community === true && recipe?.moderation_status === "approved" && recipe?.has_valid_image === true) {
    return true;
  }
  if (recipe?.user_id === targetUserId) return true;
  if (curatedIds && curatedIds.has(String(recipe?.id))) return true;
  return false;
}

function hashSeededTieBreaker(recipeId: string, dateSeed: string): number {
  const input = `${dateSeed}:${recipeId}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 45;
}

function selectRecipeForSlot(params: {
  safePool: any[];
  category: BaseCategory;
  targetCalories: number;
  targetProtein: number;
  curated: CuratedListResolution;
  usedRecipeIds: Set<string>;
  avoidRecipeIds?: Set<string>;
  dateSeed?: string;
}): {
  recipe: any | null;
  servings: number;
  curatedMode: "restrict" | "boost" | null;
  fallbackApplied: boolean;
  fallbackReason: string | null;
} {
  const {
    safePool,
    category,
    targetCalories,
    targetProtein,
    curated,
    usedRecipeIds,
    avoidRecipeIds,
    dateSeed = "",
  } = params;
  const restrictSet = getRestrictSetForCategory(curated, category);
  const boostSet = getBoostSetForCategory(curated, category);

  const pickBestFromPool = (pool: any[], tolerance: number) => {
    const scored: { recipe: any; servings: number; score: number }[] = [];
    for (const r of pool) {
      if (!recipeMatchesCategory(r, category)) continue;
      const baseCal = Number(r.calories) || 0;
      const basePro = Number(r.protein) || 0;
      if (baseCal <= 0) continue;
      const mult = roundQuarter(targetCalories / baseCal);
      const scaledCal = baseCal * mult;
      const scaledPro = basePro * mult;
      if (Number.isFinite(tolerance) && !withinTolerance(scaledCal, targetCalories, tolerance)) continue;
      const calDiff = Math.abs(scaledCal - targetCalories);
      const proDiff = Math.abs(scaledPro - targetProtein) * 2;
      const boostBonus = boostSet.has(String(r.id)) ? -120 : 0;
      const idStr = String(r.id);
      const sameDayPenalty = usedRecipeIds.has(idStr) ? 900 : 0;
      const weekRepeatPenalty = avoidRecipeIds?.has(idStr) ? 450 : 0;
      const varietyJitter = dateSeed ? hashSeededTieBreaker(idStr, dateSeed) : 0;
      scored.push({
        recipe: r,
        servings: mult,
        score: calDiff + proDiff + boostBonus + sameDayPenalty + weekRepeatPenalty + varietyJitter,
      });
    }
    scored.sort((a, b) => a.score - b.score);
    return scored[0] ?? null;
  };

  let fallbackApplied = false;
  let fallbackReason: string | null = null;
  let curatedMode: "restrict" | "boost" | null = boostSet.size > 0 ? "boost" : null;

  if (restrictSet && restrictSet.size > 0) {
    curatedMode = "restrict";
    const restrictedSafe = safePool.filter((r) => restrictSet.has(String(r.id)));
    if (restrictedSafe.length === 0) {
      fallbackApplied = true;
      fallbackReason = "restrict_pool_emptied_by_exclusions";
    } else {
      const picked =
        pickBestFromPool(restrictedSafe, 0.25) ??
        pickBestFromPool(restrictedSafe, 0.45) ??
        pickBestFromPool(restrictedSafe, Infinity);
      if (picked) {
        return {
          recipe: picked.recipe,
          servings: picked.servings,
          curatedMode: "restrict",
          fallbackApplied: false,
          fallbackReason: null,
        };
      }
      fallbackApplied = true;
      fallbackReason = "restrict_pool_emptied_by_category";
    }
  }

  const picked =
    pickBestFromPool(safePool, 0.25) ??
    pickBestFromPool(safePool, 0.45) ??
    pickBestFromPool(safePool, Infinity);
  if (picked) {
    return {
      recipe: picked.recipe,
      servings: picked.servings,
      curatedMode: boostSet.has(String(picked.recipe.id)) ? "boost" : curatedMode,
      fallbackApplied,
      fallbackReason,
    };
  }

  return {
    recipe: null,
    servings: 1,
    curatedMode,
    fallbackApplied,
    fallbackReason,
  };
}

function computeServerDailyTargets(profile: any, isTrainingDay: boolean) {
  const baseCalories = Number(profile?.target_calories) || 2200;
  const baseCarbs = Number(profile?.target_carbs) || 200;
  const baseProtein = Number(profile?.target_protein) || 140;
  const baseFats = Number(profile?.target_fats) || 65;

  const carbs = isTrainingDay ? Math.round(baseCarbs * 1.15) : Math.round(baseCarbs * 0.8);
  const calories = isTrainingDay
    ? Math.round(baseCalories + baseCarbs * 0.15 * 4)
    : Math.round(baseCalories - baseCarbs * 0.2 * 4);

  return { calories, protein: baseProtein, carbs, fats: baseFats };
}

function buildSlotsFromTemplate(
  templateSlots: any[],
  targets: { calories: number; protein: number; carbs: number; fats: number },
  userSlots: UserMealSlotRow[],
  safePool: any[],
  curated: CuratedListResolution,
  avoidRecipeIds?: Set<string>,
  dateSeed?: string
) {
  const totalPct = templateSlots.reduce((s, x) => s + (Number(x?.target_pct) || 0), 0) || 100;
  const usedRecipeIds = new Set<string>();

  return templateSlots.map((raw, idx) => {
    const pct = (Number(raw?.target_pct) || 100 / Math.max(1, templateSlots.length)) / totalPct;
    const targetCalories = Math.round(targets.calories * pct);
    const targetProtein = Math.round(targets.protein * pct);
    const targetCarbs = Math.round(targets.carbs * pct);
    const targetFats = Math.round(targets.fats * pct);

    const baseCategory: BaseCategory =
      normalizeBaseCategory(raw?.base_category) ||
      normalizeBaseCategory(raw?.meal_type) ||
      "lunch";
    const matchedUserSlot =
      userSlots.find((u) => u.id === raw?.user_slot_id) ||
      userSlots.find((u) => u.name.toLowerCase() === String(raw?.label || "").trim().toLowerCase()) ||
      userSlots.find((u) => u.base_category === baseCategory) ||
      null;

    let recipeId = raw?.recipe_id ?? null;
    let title = String(raw?.title || raw?.label || `Meal ${idx + 1}`);
    let baseCalories = Number(raw?.calories) || 0;
    let baseProtein = Number(raw?.protein) || 0;
    let baseCarbs = Number(raw?.carbs) || 0;
    let baseFats = Number(raw?.fats) || 0;
    const baseServings = Number(raw?.servings) || 1;
    let ingredients = Array.isArray(raw?.ingredients) ? raw.ingredients.map(String) : [];
    let imageUrl = enforceHttps(raw?.image_url);
    let curatedMode: "restrict" | "boost" | null = null;
    let curatedFallbackApplied = false;
    let scale = baseCalories > 0 ? roundHalf((targetCalories / baseCalories) * baseServings) : baseServings;

    if (!recipeId && safePool.length > 0) {
      const selected = selectRecipeForSlot({
        safePool,
        category: baseCategory,
        targetCalories,
        targetProtein,
        curated,
        usedRecipeIds,
        avoidRecipeIds,
        dateSeed,
      });
      if (selected.recipe) {
        const r = selected.recipe;
        recipeId = r.id;
        title = String(r.title || title);
        baseCalories = Number(r.calories) || 0;
        baseProtein = Number(r.protein) || 0;
        baseCarbs = Number(r.carbs) || 0;
        baseFats = Number(r.fats) || 0;
        ingredients = Array.isArray(r.ingredients) ? r.ingredients.map(String) : [];
        imageUrl = enforceHttps(r.image_url);
        curatedMode = selected.curatedMode;
        curatedFallbackApplied = selected.fallbackApplied;
        scale = selected.servings;
      }
    }

    if (recipeId) usedRecipeIds.add(String(recipeId));
    const mult = !raw?.recipe_id && recipeId ? scale : (baseServings > 0 ? scale / baseServings : 1);
    const perServingCal = baseCalories > 0 ? Math.round(baseCalories / (!raw?.recipe_id && recipeId ? 1 : baseServings)) : targetCalories;
    const perServingPro = baseProtein > 0 ? Math.round(baseProtein / (!raw?.recipe_id && recipeId ? 1 : baseServings)) : targetProtein;
    const perServingCarb = baseCarbs > 0 ? Math.round(baseCarbs / (!raw?.recipe_id && recipeId ? 1 : baseServings)) : targetCarbs;
    const perServingFat = baseFats > 0 ? Math.round(baseFats / (!raw?.recipe_id && recipeId ? 1 : baseServings)) : targetFats;

    return {
      slot_id: String(raw?.slot_id || `slot_${idx + 1}`),
      user_slot_id: matchedUserSlot?.id ?? null,
      base_category: baseCategory,
      meal_type: raw?.meal_type || capitalizeBaseCategory(baseCategory),
      label: String(raw?.label || matchedUserSlot?.name || raw?.meal_type || `Meal ${idx + 1}`),
      recipe_id: recipeId,
      title,
      servings: scale,
      base_calories: perServingCal,
      base_protein: perServingPro,
      base_carbs: perServingCarb,
      base_fats: perServingFat,
      calories: baseCalories > 0 ? Math.round(baseCalories * mult) : targetCalories,
      protein: baseProtein > 0 ? Math.round(baseProtein * mult) : targetProtein,
      carbs: baseCarbs > 0 ? Math.round(baseCarbs * mult) : targetCarbs,
      fats: baseFats > 0 ? Math.round(baseFats * mult) : targetFats,
      ingredients,
      image_url: imageUrl,
      target_calories: targetCalories,
      target_protein: targetProtein,
      target_carbs: targetCarbs,
      target_fats: targetFats,
      locked: Boolean(raw?.locked),
      allow_swaps: raw?.allow_swaps !== false,
      original_recipe_id: recipeId,
      swapped_at: null,
      option_group: null,
      logged: false,
      curated_mode: curatedMode,
      curated_fallback_applied: curatedFallbackApplied,
    };
  });
}

function buildSlotsFromUserSlots(
  userSlots: UserMealSlotRow[],
  targets: { calories: number; protein: number; carbs: number; fats: number },
  safePool: any[],
  curated: CuratedListResolution,
  avoidRecipeIds?: Set<string>,
  dateSeed?: string
) {
  const activeSlots = userSlots.length > 0 ? userSlots : DEFAULT_USER_MEAL_SLOTS;
  const totalPct = activeSlots.reduce((s, x) => s + (Number(x.calorie_share_pct) || 0), 0) || 100;
  const usedRecipeIds = new Set<string>();
  let anyFallback = false;
  let fallbackReason: string | null = null;
  let cumulativeCalories = 0;

  const slots = activeSlots.map((uSlot, idx) => {
    const pct = (Number(uSlot.calorie_share_pct) || 100 / Math.max(1, activeSlots.length)) / totalPct;
    const targetCalories = Math.round(targets.calories * pct);
    const targetProtein = Math.round(targets.protein * pct);
    const targetCarbs = Math.round(targets.carbs * pct);
    const targetFats = Math.round(targets.fats * pct);

    const selected = selectRecipeForSlot({
      safePool,
      category: uSlot.base_category,
      targetCalories,
      targetProtein,
      curated,
      usedRecipeIds,
      avoidRecipeIds,
      dateSeed,
    });

    if (selected.fallbackApplied) {
      anyFallback = true;
      fallbackReason = selected.fallbackReason;
    }

    const r = selected.recipe;
    if (r) usedRecipeIds.add(String(r.id));
    let mult = selected.servings || 1;
    const baseCal = Number(r?.calories) || 0;
    const basePro = Number(r?.protein) || 0;
    const baseCarb = Number(r?.carbs) || 0;
    const baseFat = Number(r?.fats) || 0;

    // Enforce daily +5% calorie cap on the final slot if cumulative rounding overshoots
    const isLastSlot = idx === activeSlots.length - 1;
    if (isLastSlot && r && baseCal > 0 && targets.calories > 0) {
      const maxAllowedTotal = Math.round(targets.calories * 1.05);
      while (cumulativeCalories + Math.round(baseCal * mult) > maxAllowedTotal && mult > 0.5) {
        mult = roundQuarter(mult - 0.25);
      }
    }

    const slotCalories = r && baseCal > 0 ? Math.round(baseCal * mult) : targetCalories;
    cumulativeCalories += slotCalories;

    return {
      slot_id: `ums_${uSlot.id || idx + 1}`,
      user_slot_id: uSlot.id.startsWith("default_") ? null : uSlot.id,
      base_category: uSlot.base_category,
      meal_type: capitalizeBaseCategory(uSlot.base_category),
      label: uSlot.name,
      recipe_id: r?.id ?? null,
      title: r ? String(r.title || uSlot.name) : uSlot.name,
      servings: mult,
      base_calories: r && baseCal > 0 ? Math.round(baseCal) : targetCalories,
      base_protein: r && basePro > 0 ? Math.round(basePro) : targetProtein,
      base_carbs: r && baseCarb > 0 ? Math.round(baseCarb) : targetCarbs,
      base_fats: r && baseFat > 0 ? Math.round(baseFat) : targetFats,
      calories: slotCalories,
      protein: r && basePro > 0 ? Math.round(basePro * mult) : targetProtein,
      carbs: r && baseCarb > 0 ? Math.round(baseCarb * mult) : targetCarbs,
      fats: r && baseFat > 0 ? Math.round(baseFat * mult) : targetFats,
      ingredients: Array.isArray(r?.ingredients) ? r.ingredients.map(String) : [],
      image_url: enforceHttps(r?.image_url),
      target_calories: targetCalories,
      target_protein: targetProtein,
      target_carbs: targetCarbs,
      target_fats: targetFats,
      locked: false,
      allow_swaps: true,
      original_recipe_id: r?.id ?? null,
      swapped_at: null,
      option_group: null,
      logged: false,
      curated_mode: selected.curatedMode,
      curated_fallback_applied: selected.fallbackApplied,
    };
  });

  return { slots, anyFallback, fallbackReason };
}

async function fetchSafeRecipePool(
  admin: any,
  targetUserId: string,
  targetProfile: any,
  curated: CuratedListResolution
) {
  const { data: baseRecipes } = await admin
    .from("recipes")
    .select("id, slug, source, user_id, title, image_url, calories, protein, carbs, fats, servings, meal_types, allergens, tags, ingredients, has_valid_image, is_community, moderation_status")
    .neq("source", "fatsecret_cache")
    .limit(250);

  const combinedMap = new Map<string, any>();
  for (const r of baseRecipes || []) {
    combinedMap.set(String(r.id), r);
  }

  if (curated.allCuratedRecipeIds.size > 0) {
    const missingIds = Array.from(curated.allCuratedRecipeIds)
      .filter((id) => !combinedMap.has(id))
      .map((id) => Number(id))
      .filter((n) => Number.isFinite(n));
    if (missingIds.length > 0) {
      const { data: extraRecipes } = await admin
        .from("recipes")
        .select("id, slug, source, user_id, title, image_url, calories, protein, carbs, fats, servings, meal_types, allergens, tags, ingredients, has_valid_image, is_community, moderation_status")
        .in("id", missingIds);
      for (const r of extraRecipes || []) {
        combinedMap.set(String(r.id), r);
      }
    }
  }

  const safePool: any[] = [];
  for (const r of combinedMap.values()) {
    if (!isRecipeVisibleForUser(r, targetUserId, curated.allCuratedRecipeIds)) continue;
    if (!passesServerDietaryFilter(r, targetProfile.dietary_preferences, targetProfile.hard_exclusions)) continue;
    safePool.push(r);
  }
  return safePool;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceKey) {
      return Response.json({ error: "Server configuration missing" }, { status: 500, headers: corsHeaders });
    }
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return Response.json({ error: "Missing authorization token" }, { status: 401, headers: corsHeaders });

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userRes, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !userRes?.user) return Response.json({ error: "Invalid session" }, { status: 401, headers: corsHeaders });
    const callerId = userRes.user.id;

    const { data: callerProfile } = await admin.from("profiles").select("id, role, is_banned").eq("id", callerId).maybeSingle();
    if (callerProfile?.is_banned) return Response.json({ error: "Account suspended" }, { status: 403, headers: corsHeaders });

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");
    const targetUserId = body?.target_user_id ? String(body.target_user_id) : callerId;
    if (targetUserId !== callerId) {
      const { data: c } = await admin.from("profiles").select("id, trainer_id, client_state").eq("id", targetUserId).maybeSingle();
      if (!c || c.trainer_id !== callerId || c.client_state === "deactivated") {
        return Response.json({ error: "Forbidden" }, { status: 403, headers: corsHeaders });
      }
    }

    const { data: targetProfile } = await admin
      .from("profiles")
      .select("id, trainer_id, client_state, assigned_meal_template_id, target_calories, target_protein, target_carbs, target_fats, hard_exclusions, dietary_preferences")
      .eq("id", targetUserId)
      .maybeSingle();
    if (!targetProfile) return Response.json({ error: "Profile not found" }, { status: 404, headers: corsHeaders });

    // For client-initiated calls where client is actively trainer-linked, require effective smart_kitchen access
    if (
      callerId === targetUserId &&
      targetProfile.trainer_id &&
      targetProfile.client_state !== "deactivated"
    ) {
      const ent = await enforceFeatureEntitlement({
        req,
        corsHeaders,
        requiredSuite: "smart_kitchen",
        legacyKeys: ["ai_meal_planner", "cooking_mode", "smart_label_scanner"],
        allowStandalonePro: true,
        featureLabel: "Meal Planner",
        userId: callerId,
      });
      if (!ent.allowed && ent.response) return ent.response;
    }

    if (action === "get_or_generate_daily_instance") {
      const targetDate = String(body?.target_date || new Date().toISOString().slice(0, 10));
      const isTrainingDay = body?.is_training_day !== undefined ? Boolean(body.is_training_day) : true;
      const forceRegenerate = Boolean(body?.force_regenerate);

      if (!forceRegenerate) {
        const { data: existing } = await admin
          .from("client_daily_meal_instances")
          .select("*")
          .eq("user_id", targetUserId)
          .eq("instance_date", targetDate)
          .maybeSingle();
        if (existing) {
          return Response.json({ instance: existing }, { status: 200, headers: corsHeaders });
        }
      }

      if (!targetProfile.assigned_meal_template_id && body?.require_template === true) {
        return Response.json({ instance: null, reason: "no_assigned_template" }, { status: 200, headers: corsHeaders });
      }

      const [{ data: userSlotRows }, curated] = await Promise.all([
        admin
          .from("user_meal_slots")
          .select("id, name, base_category, calorie_share_pct, sort_order")
          .eq("user_id", targetUserId)
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
        resolveClientCuratedLists(admin, targetProfile),
      ]);

      const activeUserSlots: UserMealSlotRow[] =
        Array.isArray(userSlotRows) && userSlotRows.length > 0
          ? userSlotRows.map((s: any) => ({
              id: String(s.id),
              name: String(s.name),
              base_category: normalizeBaseCategory(s.base_category) || "snack",
              calorie_share_pct: Number(s.calorie_share_pct) || 0,
              sort_order: Number(s.sort_order) || 0,
            }))
          : DEFAULT_USER_MEAL_SLOTS;

      const passedTargets = body?.effective_targets;
      const targets =
        passedTargets && Number(passedTargets.calories) > 0
          ? {
              calories: Math.round(Number(passedTargets.calories)),
              protein: Math.round(Number(passedTargets.protein)),
              carbs: Math.round(Number(passedTargets.carbs)),
              fats: Math.round(Number(passedTargets.fats)),
            }
          : computeServerDailyTargets(targetProfile, isTrainingDay);

      let templateId: string | null = null;
      let slots: any[] = [];
      let anyFallback = false;
      let fallbackReason: string | null = null;

      const rawAvoidIds = Array.isArray(body?.avoid_recipe_ids) ? body.avoid_recipe_ids : [];
      const avoidRecipeIds = new Set<string>(
        rawAvoidIds
          .slice(0, 100)
          .map((id: unknown) => String(id ?? "").trim())
          .filter(Boolean)
      );

      if (targetProfile.assigned_meal_template_id) {
        const { data: template } = await admin
          .from("coach_meal_templates")
          .select("*")
          .eq("id", targetProfile.assigned_meal_template_id)
          .maybeSingle();

        if (!template) {
          return Response.json({ instance: null, reason: "template_not_found" }, { status: 200, headers: corsHeaders });
        }

        templateId = template.id;
        const rawSlots = isTrainingDay
          ? (Array.isArray(template.training_day_slots) ? template.training_day_slots : [])
          : (Array.isArray(template.rest_day_slots) && template.rest_day_slots.length > 0
              ? template.rest_day_slots
              : Array.isArray(template.training_day_slots) ? template.training_day_slots : []);

        const needsPool = rawSlots.some((s: any) => !s?.recipe_id);
        const safePool = needsPool ? await fetchSafeRecipePool(admin, targetUserId, targetProfile, curated) : [];
        slots = buildSlotsFromTemplate(rawSlots, targets, activeUserSlots, safePool, curated, avoidRecipeIds, targetDate);
        anyFallback = slots.some((s: any) => s.curated_fallback_applied === true);
      } else {
        const safePool = await fetchSafeRecipePool(admin, targetUserId, targetProfile, curated);
        const built = buildSlotsFromUserSlots(activeUserSlots, targets, safePool, curated, avoidRecipeIds, targetDate);
        slots = built.slots;
        anyFallback = built.anyFallback;
        fallbackReason = built.fallbackReason;
      }

      const { data: saved, error: upsertErr } = await admin
        .from("client_daily_meal_instances")
        .upsert(
          {
            user_id: targetUserId,
            trainer_id: targetProfile.trainer_id,
            template_id: templateId,
            instance_date: targetDate,
            is_training_day: isTrainingDay,
            target_calories: targets.calories,
            target_protein: targets.protein,
            target_carbs: targets.carbs,
            target_fats: targets.fats,
            slots,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id,instance_date" }
        )
        .select("*")
        .single();

      if (upsertErr) throw upsertErr;
      return Response.json(
        {
          instance: saved,
          curated_fallback_applied: anyFallback,
          fallback_reason: fallbackReason,
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (action === "get_swap_candidates") {
      const instanceId = String(body?.instance_id || "");
      const slotId = String(body?.slot_id || "");
      const searchQuery = String(body?.query || "").trim().toLowerCase();

      const { data: inst } = await admin
        .from("client_daily_meal_instances")
        .select("*")
        .eq("id", instanceId)
        .eq("user_id", targetUserId)
        .maybeSingle();

      if (!inst) return Response.json({ error: "Daily instance not found" }, { status: 404, headers: corsHeaders });

      const slots = Array.isArray(inst.slots) ? inst.slots : [];
      const slot = slots.find((s: any) => s.slot_id === slotId);
      if (!slot) return Response.json({ error: "Slot not found" }, { status: 404, headers: corsHeaders });
      if (slot.locked || slot.allow_swaps === false) {
        return Response.json({ candidates: [], locked: true }, { status: 200, headers: corsHeaders });
      }

      const curated = await resolveClientCuratedLists(admin, targetProfile);
      const slotCategory = normalizeBaseCategory(slot.base_category || slot.meal_type);
      const restrictSet = getRestrictSetForCategory(curated, slotCategory);
      const boostSet = getBoostSetForCategory(curated, slotCategory);

      const safePool = await fetchSafeRecipePool(admin, targetUserId, targetProfile, curated);

      const targetCal = Number(slot.target_calories) || Number(slot.calories) || 500;
      const targetPro = Number(slot.target_protein) || Number(slot.protein) || 35;

      const buildSwapCandidates = (pool: any[]) => {
        const list: any[] = [];
        for (const r of pool) {
          if (!recipeMatchesCategory(r, slotCategory)) continue;
          if (String(r.id) === String(slot.recipe_id)) continue;
          if (searchQuery && !String(r.title || "").toLowerCase().includes(searchQuery)) continue;

          const baseCal = Number(r.calories) || 0;
          const basePro = Number(r.protein) || 0;
          if (baseCal <= 0) continue;

          const idealMult = roundQuarter(targetCal / baseCal);
          const tryMults = Array.from(new Set([idealMult, 1, 0.75, 1.25, 1.5, 2]));
          let matchedMult: number | null = null;
          for (const m of tryMults) {
            if (withinTenPercent(baseCal * m, targetCal) && withinTenPercent(basePro * m, targetPro)) {
              matchedMult = m;
              break;
            }
          }
          if (matchedMult === null) continue;

          const calDelta = Math.abs(Math.round(baseCal * matchedMult) - targetCal);
          const isBoosted = boostSet.has(String(r.id));
          list.push({
            recipe_id: r.id,
            title: r.title,
            image_url: enforceHttps(r.image_url),
            servings: matchedMult,
            calories: Math.round(baseCal * matchedMult),
            protein: Math.round(basePro * matchedMult),
            carbs: Math.round((Number(r.carbs) || 0) * matchedMult),
            fats: Math.round((Number(r.fats) || 0) * matchedMult),
            ingredients: Array.isArray(r.ingredients) ? r.ingredients.map(String) : [],
            meal_types: Array.isArray(r.meal_types) ? r.meal_types : [],
            is_coach_curated: curated.allCuratedRecipeIds.has(String(r.id)),
            curated_mode: restrictSet?.has(String(r.id)) ? "restrict" : isBoosted ? "boost" : null,
            _sortScore: calDelta - (isBoosted ? 120 : 0),
          });
        }
        list.sort((a, b) => a._sortScore - b._sortScore);
        return list.map(({ _sortScore, ...rest }) => rest);
      };

      let candidates: any[] = [];
      let curatedFallbackApplied = false;
      let fallbackReason: string | null = null;

      if (restrictSet && restrictSet.size > 0) {
        const restrictedSafe = safePool.filter((r) => restrictSet.has(String(r.id)));
        if (restrictedSafe.length === 0) {
          curatedFallbackApplied = true;
          fallbackReason = "restrict_pool_emptied_by_exclusions";
          candidates = buildSwapCandidates(safePool);
        } else {
          candidates = buildSwapCandidates(restrictedSafe);
          if (candidates.length === 0) {
            curatedFallbackApplied = true;
            fallbackReason = "restrict_pool_emptied_by_macro_tolerance";
            candidates = buildSwapCandidates(safePool);
          }
        }
      } else {
        candidates = buildSwapCandidates(safePool);
      }

      return Response.json(
        {
          candidates: candidates.slice(0, 20),
          locked: false,
          curated_fallback_applied: curatedFallbackApplied,
          fallback_reason: fallbackReason,
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (action === "get_category_swap_candidates") {
      const slotCategory = normalizeBaseCategory(body?.base_category) || "lunch";
      const excludeRecipeId = body?.exclude_recipe_id ? String(body.exclude_recipe_id) : "";
      const searchQuery = String(body?.query || "").trim().toLowerCase();
      const targetCal = Math.max(100, Number(body?.target_calories) || 500);
      const targetPro = Math.max(5, Number(body?.target_protein) || 35);

      const curated = await resolveClientCuratedLists(admin, targetProfile);
      const restrictSet = getRestrictSetForCategory(curated, slotCategory);
      const boostSet = getBoostSetForCategory(curated, slotCategory);
      const safePool = await fetchSafeRecipePool(admin, targetUserId, targetProfile, curated);

      const buildCategoryCandidates = (pool: any[]) => {
        const list: any[] = [];
        for (const r of pool) {
          if (!recipeMatchesCategory(r, slotCategory)) continue;
          if (excludeRecipeId && String(r.id) === excludeRecipeId) continue;
          if (searchQuery && !String(r.title || "").toLowerCase().includes(searchQuery)) continue;

          const baseCal = Number(r.calories) || 0;
          const basePro = Number(r.protein) || 0;
          if (baseCal <= 0) continue;

          const idealMult = roundQuarter(targetCal / baseCal);
          const calDelta = Math.abs(Math.round(baseCal * idealMult) - targetCal);
          const proDelta = Math.abs(Math.round(basePro * idealMult) - targetPro);
          const isBoosted = boostSet.has(String(r.id));
          list.push({
            recipe_id: r.id,
            title: r.title,
            image_url: enforceHttps(r.image_url),
            servings: idealMult,
            base_calories: Math.round(baseCal),
            base_protein: Math.round(basePro),
            base_carbs: Math.round(Number(r.carbs) || 0),
            base_fats: Math.round(Number(r.fats) || 0),
            calories: Math.round(baseCal * idealMult),
            protein: Math.round(basePro * idealMult),
            carbs: Math.round((Number(r.carbs) || 0) * idealMult),
            fats: Math.round((Number(r.fats) || 0) * idealMult),
            ingredients: Array.isArray(r.ingredients) ? r.ingredients.map(String) : [],
            meal_types: Array.isArray(r.meal_types) ? r.meal_types : [],
            is_coach_curated: curated.allCuratedRecipeIds.has(String(r.id)),
            curated_mode: restrictSet?.has(String(r.id)) ? "restrict" : isBoosted ? "boost" : null,
            _sortScore: calDelta + proDelta * 2 - (isBoosted ? 120 : 0),
          });
        }
        list.sort((a, b) => a._sortScore - b._sortScore);
        return list.map(({ _sortScore, ...rest }) => rest);
      };

      let candidates: any[] = [];
      let curatedFallbackApplied = false;
      let fallbackReason: string | null = null;

      if (restrictSet && restrictSet.size > 0) {
        const restrictedSafe = safePool.filter((r) => restrictSet.has(String(r.id)));
        if (restrictedSafe.length === 0) {
          curatedFallbackApplied = true;
          fallbackReason = "restrict_pool_emptied_by_exclusions";
          candidates = buildCategoryCandidates(safePool);
        } else {
          candidates = buildCategoryCandidates(restrictedSafe);
          if (candidates.length === 0) {
            curatedFallbackApplied = true;
            fallbackReason = "restrict_pool_emptied_by_category";
            candidates = buildCategoryCandidates(safePool);
          }
        }
      } else {
        candidates = buildCategoryCandidates(safePool);
      }

      return Response.json(
        {
          candidates: candidates.slice(0, 20),
          curated_fallback_applied: curatedFallbackApplied,
          fallback_reason: fallbackReason,
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (action === "apply_slot_swap") {
      const instanceId = String(body?.instance_id || "");
      const slotId = String(body?.slot_id || "");
      const recipeId = body?.recipe_id;
      const servings = roundQuarter(Number(body?.servings) || 1);

      const { data: inst } = await admin
        .from("client_daily_meal_instances")
        .select("*")
        .eq("id", instanceId)
        .eq("user_id", targetUserId)
        .maybeSingle();

      if (!inst) return Response.json({ error: "Daily instance not found" }, { status: 404, headers: corsHeaders });
      const slots = Array.isArray(inst.slots) ? [...inst.slots] : [];
      const idx = slots.findIndex((s: any) => s.slot_id === slotId);
      if (idx === -1) return Response.json({ error: "Slot not found" }, { status: 404, headers: corsHeaders });
      const slot = slots[idx];
      if (slot.locked || slot.allow_swaps === false) {
        return Response.json({ error: "Slot is locked by coach" }, { status: 403, headers: corsHeaders });
      }

      const { data: recipe } = await admin
        .from("recipes")
        .select("id, title, image_url, calories, protein, carbs, fats, ingredients, allergens, tags, source, user_id, has_valid_image, is_community, moderation_status")
        .eq("id", recipeId)
        .maybeSingle();
      if (!recipe) return Response.json({ error: "Recipe not found" }, { status: 404, headers: corsHeaders });

      const curated = await resolveClientCuratedLists(admin, targetProfile);
      if (!isRecipeVisibleForUser(recipe, targetUserId, curated.allCuratedRecipeIds)) {
        return Response.json({ error: "Recipe not accessible" }, { status: 403, headers: corsHeaders });
      }

      if (!passesServerDietaryFilter(recipe, targetProfile.dietary_preferences, targetProfile.hard_exclusions)) {
        return Response.json({ error: "Recipe violates your dietary preferences or exclusions" }, { status: 422, headers: corsHeaders });
      }

      const slotCategory = normalizeBaseCategory(slot.base_category || slot.meal_type);
      const restrictSet = getRestrictSetForCategory(curated, slotCategory);
      if (restrictSet && restrictSet.size > 0 && !restrictSet.has(String(recipe.id))) {
        const safePool = await fetchSafeRecipePool(admin, targetUserId, targetProfile, curated);
        const hasValidRestricted = safePool.some((r) => restrictSet.has(String(r.id)));
        if (hasValidRestricted) {
          return Response.json({ error: "Recipe is not in your coach's restricted recipe list" }, { status: 422, headers: corsHeaders });
        }
      }

      const newCal = Math.round((Number(recipe.calories) || 0) * servings);
      const newPro = Math.round((Number(recipe.protein) || 0) * servings);
      const targetCal = Number(slot.target_calories) || Number(slot.calories);
      const targetPro = Number(slot.target_protein) || Number(slot.protein);

      if (!withinTenPercent(newCal, targetCal) || !withinTenPercent(newPro, targetPro)) {
        return Response.json({ error: "Swap exceeds +/-10% macro tolerance for this slot" }, { status: 422, headers: corsHeaders });
      }

      slots[idx] = {
        ...slot,
        recipe_id: recipe.id,
        title: recipe.title,
        image_url: enforceHttps(recipe.image_url),
        servings,
        calories: newCal,
        protein: newPro,
        carbs: Math.round((Number(recipe.carbs) || 0) * servings),
        fats: Math.round((Number(recipe.fats) || 0) * servings),
        ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients.map(String) : [],
        swapped_at: new Date().toISOString(),
      };

      const { data: updated, error: updErr } = await admin
        .from("client_daily_meal_instances")
        .update({ slots, updated_at: new Date().toISOString() })
        .eq("id", instanceId)
        .select("*")
        .single();
      if (updErr) throw updErr;
      return Response.json({ instance: updated }, { status: 200, headers: corsHeaders });
    }

    if (action === "add_dynamic_slot") {
      const instanceId = String(body?.instance_id || "");
      const mode = body?.mode === "extra_allowance" ? "extra_allowance" : "rebalance_remaining";
      const mealType = String(body?.meal_type || "Snack");
      const title = String(body?.title || "Added Meal").trim();
      const addCal = Math.max(50, Math.round(Number(body?.calories) || 250));
      const addPro = Math.max(0, Math.round(Number(body?.protein) || 20));
      const addCarbs = Math.max(0, Math.round(Number(body?.carbs) || 25));
      const addFats = Math.max(0, Math.round(Number(body?.fats) || 8));

      const { data: inst } = await admin
        .from("client_daily_meal_instances")
        .select("*")
        .eq("id", instanceId)
        .eq("user_id", targetUserId)
        .maybeSingle();

      if (!inst) return Response.json({ error: "Daily instance not found" }, { status: 404, headers: corsHeaders });
      let slots = Array.isArray(inst.slots) ? [...inst.slots] : [];

      if (mode === "rebalance_remaining") {
        const adjustable = slots.filter((s: any) => !s.locked && !s.logged && s.calories > 0);
        const adjustableTotalCal = adjustable.reduce((sum: number, s: any) => sum + (Number(s.calories) || 0), 0);
        if (adjustableTotalCal > addCal + 100) {
          const factor = Math.max(0.5, (adjustableTotalCal - addCal) / adjustableTotalCal);
          slots = slots.map((s: any) => {
            if (s.locked || s.logged || s.calories <= 0) return s;
            const nextCal = Math.round(s.calories * factor);
            const nextPro = Math.round(s.protein * factor);
            const nextCarbs = Math.round(s.carbs * factor);
            const nextFats = Math.round(s.fats * factor);
            return {
              ...s,
              servings: roundQuarter((Number(s.servings) || 1) * factor),
              calories: nextCal,
              protein: nextPro,
              carbs: nextCarbs,
              fats: nextFats,
              target_calories: nextCal,
              target_protein: nextPro,
              target_carbs: nextCarbs,
              target_fats: nextFats,
            };
          });
        }
      }

      const newSlot = {
        slot_id: `dyn_${Date.now()}`,
        meal_type: mealType,
        label: mode === "extra_allowance" ? `${mealType} (Option B Extra)` : `${mealType} (Option A)`,
        recipe_id: body?.recipe_id ?? null,
        title,
        servings: 1,
        calories: addCal,
        protein: addPro,
        carbs: addCarbs,
        fats: addFats,
        ingredients: Array.isArray(body?.ingredients) ? body.ingredients.map(String) : [],
        image_url: enforceHttps(body?.image_url),
        target_calories: addCal,
        target_protein: addPro,
        target_carbs: addCarbs,
        target_fats: addFats,
        locked: false,
        allow_swaps: true,
        original_recipe_id: body?.recipe_id ?? null,
        swapped_at: null,
        option_group: mode === "extra_allowance" ? "B" : "A",
        logged: false,
      };

      slots.push(newSlot);
      const { data: updated, error: updErr } = await admin
        .from("client_daily_meal_instances")
        .update({ slots, updated_at: new Date().toISOString() })
        .eq("id", instanceId)
        .select("*")
        .single();
      if (updErr) throw updErr;
      return Response.json({ instance: updated }, { status: 200, headers: corsHeaders });
    }

    if (action === "toggle_slot_logged") {
      const instanceId = String(body?.instance_id || "");
      const slotId = String(body?.slot_id || "");
      const logged = Boolean(body?.logged);

      const { data: inst } = await admin
        .from("client_daily_meal_instances")
        .select("*")
        .eq("id", instanceId)
        .eq("user_id", targetUserId)
        .maybeSingle();
      if (!inst) return Response.json({ error: "Daily instance not found" }, { status: 404, headers: corsHeaders });

      const slots = (Array.isArray(inst.slots) ? inst.slots : []).map((s: any) =>
        s.slot_id === slotId ? { ...s, logged } : s
      );
      const { data: updated, error: updErr } = await admin
        .from("client_daily_meal_instances")
        .update({ slots, updated_at: new Date().toISOString() })
        .eq("id", instanceId)
        .select("*")
        .single();
      if (updErr) throw updErr;
      return Response.json({ instance: updated }, { status: 200, headers: corsHeaders });
    }
    return Response.json({ error: `Unknown action: ${action}` }, { status: 400, headers: corsHeaders });
  } catch (err: any) {
    console.error("[meal-engine] Unexpected error:", err);
    return Response.json(
      { error: "Unable to update your meal plan right now. Please try again." },
      { status: 500, headers: corsHeaders }
    );
  }
});
