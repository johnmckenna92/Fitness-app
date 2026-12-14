import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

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

function withinTenPercent(value: number, target: number): boolean {
  if (target <= 0) return true;
  const ratio = value / target;
  return ratio >= 0.9 && ratio <= 1.1;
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
  targets: { calories: number; protein: number; carbs: number; fats: number }
) {
  const totalPct = templateSlots.reduce((s, x) => s + (Number(x?.target_pct) || 0), 0) || 100;
  return templateSlots.map((raw, idx) => {
    const pct = (Number(raw?.target_pct) || 100 / Math.max(1, templateSlots.length)) / totalPct;
    const targetCalories = Math.round(targets.calories * pct);
    const targetProtein = Math.round(targets.protein * pct);
    const targetCarbs = Math.round(targets.carbs * pct);
    const targetFats = Math.round(targets.fats * pct);

    const baseCalories = Number(raw?.calories) || 0;
    const baseServings = Number(raw?.servings) || 1;
    const scale = baseCalories > 0 ? roundHalf((targetCalories / baseCalories) * baseServings) : baseServings;
    const mult = baseServings > 0 ? scale / baseServings : 1;

    return {
      slot_id: String(raw?.slot_id || `slot_${idx + 1}`),
      meal_type: raw?.meal_type || "Lunch",
      label: String(raw?.label || raw?.meal_type || `Meal ${idx + 1}`),
      recipe_id: raw?.recipe_id ?? null,
      title: String(raw?.title || raw?.label || `Meal ${idx + 1}`),
      servings: scale,
      calories: baseCalories > 0 ? Math.round(baseCalories * mult) : targetCalories,
      protein: Number(raw?.protein) > 0 ? Math.round(Number(raw.protein) * mult) : targetProtein,
      carbs: Number(raw?.carbs) > 0 ? Math.round(Number(raw.carbs) * mult) : targetCarbs,
      fats: Number(raw?.fats) > 0 ? Math.round(Number(raw.fats) * mult) : targetFats,
      ingredients: Array.isArray(raw?.ingredients) ? raw.ingredients.map(String) : [],
      image_url: enforceHttps(raw?.image_url),
      target_calories: targetCalories,
      target_protein: targetProtein,
      target_carbs: targetCarbs,
      target_fats: targetFats,
      locked: Boolean(raw?.locked),
      allow_swaps: raw?.allow_swaps !== false,
      original_recipe_id: raw?.recipe_id ?? null,
      swapped_at: null,
      option_group: null,
      logged: false,
    };
  });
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
      .select("id, trainer_id, assigned_meal_template_id, target_calories, target_protein, target_carbs, target_fats, hard_exclusions, dietary_preferences")
      .eq("id", targetUserId)
      .maybeSingle();
    if (!targetProfile) return Response.json({ error: "Profile not found" }, { status: 404, headers: corsHeaders });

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

      if (!targetProfile.assigned_meal_template_id) {
        return Response.json({ instance: null, reason: "no_assigned_template" }, { status: 200, headers: corsHeaders });
      }

      const { data: template } = await admin
        .from("coach_meal_templates")
        .select("*")
        .eq("id", targetProfile.assigned_meal_template_id)
        .maybeSingle();

      if (!template) {
        return Response.json({ instance: null, reason: "template_not_found" }, { status: 200, headers: corsHeaders });
      }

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

      const rawSlots = isTrainingDay
        ? (Array.isArray(template.training_day_slots) ? template.training_day_slots : [])
        : (Array.isArray(template.rest_day_slots) && template.rest_day_slots.length > 0
            ? template.rest_day_slots
            : Array.isArray(template.training_day_slots) ? template.training_day_slots : []);

      const slots = buildSlotsFromTemplate(rawSlots, targets);

      const { data: saved, error: upsertErr } = await admin
        .from("client_daily_meal_instances")
        .upsert(
          {
            user_id: targetUserId,
            trainer_id: targetProfile.trainer_id,
            template_id: template.id,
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
      return Response.json({ instance: saved }, { status: 200, headers: corsHeaders });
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

      const { data: recipes } = await admin
        .from("recipes")
        .select("id, slug, source, user_id, title, image_url, calories, protein, carbs, fats, servings, meal_types, allergens, tags, ingredients, has_valid_image, is_community, moderation_status")
        .neq("source", "fatsecret_cache")
        .limit(200);

      const exclusions: string[] = [
        ...(Array.isArray(targetProfile.hard_exclusions) ? targetProfile.hard_exclusions : []),
      ].map((e) => String(e).toLowerCase());

      const targetCal = Number(slot.target_calories) || Number(slot.calories) || 500;
      const targetPro = Number(slot.target_protein) || Number(slot.protein) || 35;
      const candidates: any[] = [];

      for (const r of recipes || []) {
        const isPublic = r.source === "macrostack_catalog" && r.has_valid_image === true;
        const isCommunity = r.is_community === true && r.moderation_status === "approved" && r.has_valid_image === true;
        const isOwner = r.user_id === targetUserId;
        if (!isPublic && !isCommunity && !isOwner) continue;
        if (String(r.id) === String(slot.recipe_id)) continue;
        if (searchQuery && !String(r.title || "").toLowerCase().includes(searchQuery)) continue;

        const allergens = Array.isArray(r.allergens) ? r.allergens.map((a: any) => String(a).toLowerCase()) : [];
        const ings = Array.isArray(r.ingredients) ? r.ingredients.map((i: any) => String(i).toLowerCase()) : [];
        if (exclusions.some((ex) => allergens.some((a: string) => a.includes(ex)) || ings.some((i: string) => i.includes(ex)))) {
          continue;
        }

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

        candidates.push({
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
        });
      }

      candidates.sort((a, b) => Math.abs(a.calories - targetCal) - Math.abs(b.calories - targetCal));
      return Response.json({ candidates: candidates.slice(0, 20), locked: false }, { status: 200, headers: corsHeaders });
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
        .select("id, title, image_url, calories, protein, carbs, fats, ingredients")
        .eq("id", recipeId)
        .maybeSingle();
      if (!recipe) return Response.json({ error: "Recipe not found" }, { status: 404, headers: corsHeaders });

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
    return Response.json({ error: err?.message || "Internal error" }, { status: 500, headers: corsHeaders });
  }
});
