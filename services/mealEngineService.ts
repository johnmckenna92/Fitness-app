import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../lib/supabase";
import { DailyTargets } from "../ctx/AuthContext";
import {
  ClientDailyMealInstance,
  DynamicSlotMode,
  MealType,
} from "../types/database";

export const DAILY_MEAL_INSTANCE_PREFIX = "@daily_meal_instance_";

export interface SwapCandidate {
  recipe_id: string | number;
  title: string;
  image_url: string | null;
  servings: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  ingredients: string[];
  meal_types: string[];
}

function getCacheKey(userId: string, dateStr: string): string {
  return `${DAILY_MEAL_INSTANCE_PREFIX}${userId}_${dateStr}`;
}

async function readLocalInstance(
  userId: string,
  dateStr: string
): Promise<ClientDailyMealInstance | null> {
  try {
    const raw = await AsyncStorage.getItem(getCacheKey(userId, dateStr));
    if (!raw) return null;
    return JSON.parse(raw) as ClientDailyMealInstance;
  } catch {
    return null;
  }
}

async function writeLocalInstance(
  userId: string,
  instance: ClientDailyMealInstance
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      getCacheKey(userId, instance.instance_date),
      JSON.stringify(instance)
    );
  } catch {
    // Non-blocking
  }
}

export async function getOrGenerateDailyInstance(params: {
  userId: string;
  dateStr: string;
  isTrainingDay: boolean;
  effectiveTargets: DailyTargets;
  forceRegenerate?: boolean;
  avoidRecipeIds?: string[];
}): Promise<ClientDailyMealInstance | null> {
  const { userId, dateStr, isTrainingDay, effectiveTargets, forceRegenerate, avoidRecipeIds } = params;
  if (!userId) return null;

  try {
    const { data, error } = await supabase.functions.invoke("meal-engine", {
      body: {
        action: "get_or_generate_daily_instance",
        target_date: dateStr,
        is_training_day: isTrainingDay,
        effective_targets: {
          calories: effectiveTargets.calories,
          protein: effectiveTargets.protein,
          carbs: effectiveTargets.carbs,
          fats: effectiveTargets.fats,
        },
        force_regenerate: Boolean(forceRegenerate),
        ...(Array.isArray(avoidRecipeIds) && avoidRecipeIds.length > 0
          ? { avoid_recipe_ids: avoidRecipeIds.slice(0, 100) }
          : {}),
      },
    });
    if (!error && data?.instance) {
      const inst = data.instance as ClientDailyMealInstance;
      await writeLocalInstance(userId, inst);
      return inst;
    }
  } catch (err) {
    console.warn("[mealEngineService] getOrGenerateDailyInstance fallback:", err);
  }

  return readLocalInstance(userId, dateStr);
}

export async function fetchSwapCandidates(params: {
  instanceId: string;
  slotId: string;
  query?: string;
}): Promise<{ candidates: SwapCandidate[]; locked: boolean }> {
  const { data, error } = await supabase.functions.invoke("meal-engine", {
    body: {
      action: "get_swap_candidates",
      instance_id: params.instanceId,
      slot_id: params.slotId,
      query: params.query || "",
    },
  });
  if (error) {
    throw new Error(error.message || "Failed to load swap candidates");
  }
  return {
    candidates: Array.isArray(data?.candidates) ? data.candidates : [],
    locked: Boolean(data?.locked),
  };
}

export async function fetchCategorySwapCandidates(params: {
  baseCategory: string;
  targetCalories: number;
  targetProtein: number;
  excludeRecipeId?: string | number;
  query?: string;
}): Promise<SwapCandidate[]> {
  const { data, error } = await supabase.functions.invoke("meal-engine", {
    body: {
      action: "get_category_swap_candidates",
      base_category: params.baseCategory,
      target_calories: params.targetCalories,
      target_protein: params.targetProtein,
      exclude_recipe_id: params.excludeRecipeId ?? null,
      query: params.query || "",
    },
  });
  if (error) {
    throw new Error(error.message || "Failed to load meal suggestions");
  }
  return Array.isArray(data?.candidates) ? data.candidates : [];
}

export async function applySlotSwap(params: {
  userId: string;
  instanceId: string;
  slotId: string;
  recipeId: string | number;
  servings: number;
}): Promise<ClientDailyMealInstance> {
  const { data, error } = await supabase.functions.invoke("meal-engine", {
    body: {
      action: "apply_slot_swap",
      instance_id: params.instanceId,
      slot_id: params.slotId,
      recipe_id: params.recipeId,
      servings: params.servings,
    },
  });
  if (error || !data?.instance) {
    throw new Error(error?.message || data?.error || "Failed to apply meal swap");
  }
  const inst = data.instance as ClientDailyMealInstance;
  await writeLocalInstance(params.userId, inst);
  return inst;
}

export async function addDynamicMealSlot(params: {
  userId: string;
  instanceId: string;
  mode: DynamicSlotMode;
  mealType: MealType;
  title: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}): Promise<ClientDailyMealInstance> {
  const { data, error } = await supabase.functions.invoke("meal-engine", {
    body: {
      action: "add_dynamic_slot",
      instance_id: params.instanceId,
      mode: params.mode,
      meal_type: params.mealType,
      title: params.title,
      calories: params.calories,
      protein: params.protein,
      carbs: params.carbs,
      fats: params.fats,
    },
  });
  if (error || !data?.instance) {
    throw new Error(error?.message || data?.error || "Failed to add meal slot");
  }
  const inst = data.instance as ClientDailyMealInstance;
  await writeLocalInstance(params.userId, inst);
  return inst;
}

export async function toggleSlotLogged(params: {
  userId: string;
  instanceId: string;
  slotId: string;
  logged: boolean;
}): Promise<ClientDailyMealInstance> {
  const { data, error } = await supabase.functions.invoke("meal-engine", {
    body: {
      action: "toggle_slot_logged",
      instance_id: params.instanceId,
      slot_id: params.slotId,
      logged: params.logged,
    },
  });
  if (error || !data?.instance) {
    throw new Error(error?.message || data?.error || "Failed to update slot status");
  }
  const inst = data.instance as ClientDailyMealInstance;
  await writeLocalInstance(params.userId, inst);
  return inst;
}
