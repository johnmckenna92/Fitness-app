import { SupabaseClient } from "jsr:@supabase/supabase-js@^2";

export type BaseCategory = "breakfast" | "lunch" | "dinner" | "snack";

const SMART_KITCHEN_ADDON_KEYS = new Set([
  "smart_kitchen",
  "ai_meal_planner",
  "smart_label_scanner",
  "recipe_ocr",
  "web_recipe_importer",
  "cooking_mode",
  "grocery_analytics",
]);

export interface CuratedListResolution {
  hasActiveAssignments: boolean;
  restrictByCategory: Record<BaseCategory, Set<string>>;
  restrictGlobal: Set<string>;
  boostByCategory: Record<BaseCategory, Set<string>>;
  boostGlobal: Set<string>;
  allCuratedRecipeIds: Set<string>;
}

export function createEmptyCuratedResolution(): CuratedListResolution {
  return {
    hasActiveAssignments: false,
    restrictByCategory: {
      breakfast: new Set<string>(),
      lunch: new Set<string>(),
      dinner: new Set<string>(),
      snack: new Set<string>(),
    },
    restrictGlobal: new Set<string>(),
    boostByCategory: {
      breakfast: new Set<string>(),
      lunch: new Set<string>(),
      dinner: new Set<string>(),
      snack: new Set<string>(),
    },
    boostGlobal: new Set<string>(),
    allCuratedRecipeIds: new Set<string>(),
  };
}

export function normalizeBaseCategory(val: unknown): BaseCategory | null {
  const s = String(val || "").trim().toLowerCase();
  if (s === "breakfast" || s === "lunch" || s === "dinner" || s === "snack") {
    return s;
  }
  return null;
}

export function capitalizeBaseCategory(cat: BaseCategory): "Breakfast" | "Lunch" | "Dinner" | "Snack" {
  switch (cat) {
    case "breakfast":
      return "Breakfast";
    case "lunch":
      return "Lunch";
    case "dinner":
      return "Dinner";
    case "snack":
      return "Snack";
  }
}

export async function resolveClientCuratedLists(
  admin: SupabaseClient,
  profile: { id: string; trainer_id?: string | null; client_state?: string | null } | null
): Promise<CuratedListResolution> {
  const empty = createEmptyCuratedResolution();
  if (!profile?.id || !profile.trainer_id || profile.client_state === "deactivated") {
    return empty;
  }

  const { data: license } = await admin
    .from("trainer_licenses")
    .select("is_active, expires_at, add_ons")
    .eq("trainer_id", profile.trainer_id)
    .maybeSingle();

  if (!license || !license.is_active) return empty;
  if (license.expires_at && new Date(license.expires_at).getTime() <= Date.now()) {
    return empty;
  }
  const addOns = Array.isArray(license.add_ons) ? license.add_ons.map(String) : [];
  if (!addOns.some((k) => SMART_KITCHEN_ADDON_KEYS.has(k))) {
    return empty;
  }

  const { data: suiteAccess } = await admin
    .from("trainer_client_suite_access")
    .select("enabled")
    .eq("trainer_id", profile.trainer_id)
    .eq("client_id", profile.id)
    .eq("suite_key", "smart_kitchen")
    .eq("enabled", true)
    .maybeSingle();

  if (!suiteAccess?.enabled) {
    return empty;
  }

  const { data: assignments } = await admin
    .from("client_assigned_lists")
    .select("list_id, mode, trainer_recipe_lists!inner(id, trainer_id, base_category, is_active)")
    .eq("client_id", profile.id)
    .eq("trainer_id", profile.trainer_id)
    .eq("is_active", true);

  if (!assignments || assignments.length === 0) return empty;

  const validAssignments = assignments.filter((row: any) => {
    const listObj = Array.isArray(row.trainer_recipe_lists)
      ? row.trainer_recipe_lists[0]
      : row.trainer_recipe_lists;
    return Boolean(
      listObj &&
        listObj.is_active === true &&
        listObj.trainer_id === profile.trainer_id
    );
  });

  if (validAssignments.length === 0) return empty;

  const listIds = validAssignments.map((a: any) => String(a.list_id));
  const { data: items } = await admin
    .from("trainer_recipe_list_items")
    .select("list_id, recipe_id")
    .in("list_id", listIds);

  if (!items || items.length === 0) return empty;

  const itemsByList = new Map<string, string[]>();
  for (const item of items) {
    const lid = String(item.list_id);
    const rid = String(item.recipe_id);
    const arr = itemsByList.get(lid) || [];
    arr.push(rid);
    itemsByList.set(lid, arr);
  }

  for (const row of validAssignments as any[]) {
    const lid = String(row.list_id);
    const listObj = Array.isArray(row.trainer_recipe_lists)
      ? row.trainer_recipe_lists[0]
      : row.trainer_recipe_lists;
    const cat = normalizeBaseCategory(listObj?.base_category);
    const mode = row.mode === "restrict" ? "restrict" : "boost";
    const rids = itemsByList.get(lid) || [];
    if (rids.length === 0) continue;

    empty.hasActiveAssignments = true;
    for (const rid of rids) {
      empty.allCuratedRecipeIds.add(rid);
      if (mode === "restrict") {
        if (cat) empty.restrictByCategory[cat].add(rid);
        else empty.restrictGlobal.add(rid);
      } else {
        if (cat) empty.boostByCategory[cat].add(rid);
        else empty.boostGlobal.add(rid);
      }
    }
  }

  return empty;
}

export function getRestrictSetForCategory(
  res: CuratedListResolution,
  category?: BaseCategory | null
): Set<string> | null {
  if (!res.hasActiveAssignments) return null;
  if (category && res.restrictByCategory[category].size > 0) {
    return res.restrictByCategory[category];
  }
  if (res.restrictGlobal.size > 0) {
    return res.restrictGlobal;
  }
  return null;
}

export function getBoostSetForCategory(
  res: CuratedListResolution,
  category?: BaseCategory | null
): Set<string> {
  const combined = new Set<string>(res.boostGlobal);
  if (category) {
    for (const id of res.boostByCategory[category]) {
      combined.add(id);
    }
  }
  return combined;
}
