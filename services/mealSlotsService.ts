import { supabase } from "../lib/supabase";
import { BaseMealCategory, MealType, UserMealSlot } from "../types/database";

export const DEFAULT_USER_MEAL_SLOTS: Omit<UserMealSlot, "user_id">[] = [
  { id: "default-breakfast", name: "Breakfast", base_category: "breakfast", calorie_share_pct: 25, sort_order: 0, is_active: true },
  { id: "default-lunch", name: "Lunch", base_category: "lunch", calorie_share_pct: 35, sort_order: 1, is_active: true },
  { id: "default-dinner", name: "Dinner", base_category: "dinner", calorie_share_pct: 30, sort_order: 2, is_active: true },
  { id: "default-snack", name: "Snack", base_category: "snack", calorie_share_pct: 10, sort_order: 3, is_active: true },
];

export function capitalizeBaseCategory(category: BaseMealCategory | string): MealType {
  switch (String(category).toLowerCase()) {
    case "breakfast":
      return "Breakfast";
    case "lunch":
      return "Lunch";
    case "dinner":
      return "Dinner";
    default:
      return "Snack";
  }
}

export function buildBalancedShares(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(100 / count);
  const remainder = 100 - base * count;
  return Array.from({ length: count }, (_, idx) => (idx === 0 ? base + remainder : base));
}

export async function fetchUserMealSlots(userId: string): Promise<UserMealSlot[]> {
  if (!userId) return [];
  const { data, error } = await (supabase as any)
    .from("user_meal_slots")
    .select("id, user_id, name, base_category, calorie_share_pct, sort_order, is_active, created_at, updated_at")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    console.warn("[mealSlotsService] fetchUserMealSlots fallback:", error.message);
    return DEFAULT_USER_MEAL_SLOTS.map((s) => ({ ...s, user_id: userId }));
  }

  if (!data || data.length === 0) {
    return DEFAULT_USER_MEAL_SLOTS.map((s) => ({ ...s, user_id: userId }));
  }

  return data.map((row: any) => ({
    ...row,
    calorie_share_pct: Number(row.calorie_share_pct) || 0,
    sort_order: Number(row.sort_order) || 0,
  })) as UserMealSlot[];
}

export async function createUserMealSlot(
  userId: string,
  input: {
    name: string;
    base_category: BaseMealCategory;
    calorie_share_pct: number;
    sort_order: number;
  }
): Promise<UserMealSlot> {
  const { data, error } = await (supabase as any)
    .from("user_meal_slots")
    .insert({
      user_id: userId,
      name: input.name.trim(),
      base_category: input.base_category,
      calorie_share_pct: Math.max(0, Math.min(100, Number(input.calorie_share_pct) || 0)),
      sort_order: Math.max(0, Math.round(input.sort_order)),
      is_active: true,
    })
    .select("*")
    .single();

  if (error) throw error;
  return {
    ...data,
    calorie_share_pct: Number(data.calorie_share_pct) || 0,
    sort_order: Number(data.sort_order) || 0,
  } as UserMealSlot;
}

export async function updateUserMealSlot(
  userId: string,
  slotId: string,
  patch: Partial<Pick<UserMealSlot, "name" | "base_category" | "calorie_share_pct" | "sort_order" | "is_active">>
): Promise<void> {
  const payload: Record<string, any> = {};
  if (patch.name !== undefined) payload.name = patch.name.trim();
  if (patch.base_category !== undefined) payload.base_category = patch.base_category;
  if (patch.calorie_share_pct !== undefined) {
    payload.calorie_share_pct = Math.max(0, Math.min(100, Number(patch.calorie_share_pct) || 0));
  }
  if (patch.sort_order !== undefined) payload.sort_order = Math.max(0, Math.round(patch.sort_order));
  if (patch.is_active !== undefined) payload.is_active = patch.is_active;

  const { error } = await (supabase as any)
    .from("user_meal_slots")
    .update(payload)
    .eq("id", slotId)
    .eq("user_id", userId);

  if (error) throw error;
}

export async function reorderUserMealSlots(userId: string, orderedIds: string[]): Promise<void> {
  await Promise.all(
    orderedIds.map((id, idx) =>
      (supabase as any)
        .from("user_meal_slots")
        .update({ sort_order: idx })
        .eq("id", id)
        .eq("user_id", userId)
    )
  );
}

export async function autoBalanceUserMealSlots(userId: string, slots: UserMealSlot[]): Promise<UserMealSlot[]> {
  const realSlots = slots.filter((s) => !s.id.startsWith("default-"));
  const shares = buildBalancedShares(realSlots.length);
  await Promise.all(
    realSlots.map((slot, idx) =>
      (supabase as any)
        .from("user_meal_slots")
        .update({ calorie_share_pct: shares[idx] })
        .eq("id", slot.id)
        .eq("user_id", userId)
    )
  );
  return fetchUserMealSlots(userId);
}

export async function saveMealSlotsBatch(
  userId: string,
  draftSlots: UserMealSlot[],
  removedIds: string[] = []
): Promise<UserMealSlot[]> {
  if (!userId) return [];

  // 1. Deactivate removed persisted slots
  const realRemoved = removedIds.filter((id) => id && !id.startsWith("default-") && !id.startsWith("draft-"));
  if (realRemoved.length > 0) {
    await Promise.all(
      realRemoved.map((id) =>
        (supabase as any)
          .from("user_meal_slots")
          .update({ is_active: false })
          .eq("id", id)
          .eq("user_id", userId)
      )
    );
  }

  // 2. Insert new draft slots or update existing persisted slots
  for (let idx = 0; idx < draftSlots.length; idx++) {
    const slot = draftSlots[idx];
    const isNew = slot.id.startsWith("draft-") || slot.id.startsWith("default-");
    const cleanName = slot.name.trim() || capitalizeBaseCategory(slot.base_category);
    const share = Math.max(0, Math.min(100, Number(slot.calorie_share_pct) || 0));

    if (isNew) {
      await createUserMealSlot(userId, {
        name: cleanName,
        base_category: slot.base_category,
        calorie_share_pct: share,
        sort_order: idx,
      });
    } else {
      await updateUserMealSlot(userId, slot.id, {
        name: cleanName,
        base_category: slot.base_category,
        calorie_share_pct: share,
        sort_order: idx,
        is_active: true,
      });
    }
  }

  return fetchUserMealSlots(userId);
}

