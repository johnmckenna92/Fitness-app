import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  ResolvedStackLayer,
  STACK_ARCHETYPES,
  StackArchetypeId,
  sumStackMacros,
} from "../constants/stackCatalogue";
import { supabase } from "../lib/supabase";
import { getWeekStartDate } from "./mealPlannerService";
import { createCustomRecipe, normalizeRecipe, updateRecipe } from "./recipeService";
import { appendRawIngredients, saveShopWeekStartDate } from "./shoppingListService";
import { Recipe } from "../types/database";

export async function fetchUserSavedStacks(): Promise<{
  stacks: Recipe[];
  count: number;
  error: string | null;
}> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    const { data, error } = await supabase.functions.invoke("get-recipes", {
      headers,
      body: { action: "list_user_stacks" },
    });

    if (error || data?.error) {
      return {
        stacks: [],
        count: 0,
        error: data?.error || "Unable to load your saved Stacks right now.",
      };
    }

    const rawList = Array.isArray(data?.recipes) ? data.recipes : [];
    const stacks = rawList.map((r: unknown) => normalizeRecipe(r));
    return {
      stacks,
      count: typeof data?.saved_stack_count === "number" ? data.saved_stack_count : stacks.length,
      error: null,
    };
  } catch (err) {
    console.warn("[stackService] fetchUserSavedStacks error:", err);
    return {
      stacks: [],
      count: 0,
      error: "Unable to load your saved Stacks right now.",
    };
  }
}

export function formatStackIngredientsForRecipe(layers: ResolvedStackLayer[]): string[] {
  return layers.map((l) => `${l.grams}g ${l.ingredient.name}`);
}

export function buildStackInstructions(
  archetype: StackArchetypeId,
  layers: ResolvedStackLayer[]
): string[] {
  const prepSteps = layers.map(
    (l) => `${l.ingredient.name} (${l.grams}g): ${l.ingredient.prepHint}`
  );
  const archLabel =
    STACK_ARCHETYPES.find((a) => a.id === archetype)?.label || "Stack";
  prepSteps.push(`Assemble your ${archLabel} layers and serve immediately.`);
  return prepSteps;
}

export interface SaveStackResult {
  recipe: Recipe | null;
  error: string | null;
  limitCode?: "STACK_LIMIT_REACHED" | "STACK_LIMIT_COACH_LOCKED";
}

export async function saveStackAsRecipe(params: {
  existingRecipeId?: string | number | null;
  title: string;
  archetype: StackArchetypeId;
  layers: ResolvedStackLayer[];
}): Promise<SaveStackResult> {
  const { existingRecipeId, title, archetype, layers } = params;
  const totals = sumStackMacros(layers);
  const ingredients = formatStackIngredientsForRecipe(layers);
  const instructions = buildStackInstructions(archetype, layers);
  const allergens = Array.from(
    new Set(layers.flatMap((l) => l.ingredient.allergens))
  );
  const archMeta = STACK_ARCHETYPES.find((a) => a.id === archetype);
  const tags = ["macrostack_stack", `stack_${archetype}`];

  if (existingRecipeId) {
    const res = await updateRecipe(existingRecipeId, {
      title: title.trim() || archMeta?.defaultTitle || "Custom Stack",
      prep_time: "15 mins",
      cook_time: "10 mins",
      total_time: "20 mins",
      servings: 1,
      calories: totals.calories,
      protein: totals.protein,
      carbs: totals.carbs,
      fats: totals.fats,
      ingredients,
      ingredient_quantities: ingredients,
      instructions,
      tags,
    });
    return { recipe: res.data, error: res.error };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    const { data, error } = await supabase.functions.invoke("get-recipes", {
      headers,
      body: {
        action: "create_recipe",
        recipe: {
          title: title.trim() || archMeta?.defaultTitle || "Custom Stack",
          description: `${archMeta?.label || "Custom Stack"} — ${totals.calories} kcal, ${totals.protein}g protein`,
          prep_time: "15 mins",
          cook_time: "10 mins",
          total_time: "20 mins",
          ingredients,
          ingredient_quantities: ingredients,
          instructions,
          tags,
          meal_types: [archMeta?.mealType || "Dinner"],
          allergens,
          calories: totals.calories,
          protein: totals.protein,
          carbs: totals.carbs,
          fats: totals.fats,
          servings: 1,
        },
      },
    });

    if (data?.code === "STACK_LIMIT_REACHED" || data?.code === "STACK_LIMIT_COACH_LOCKED") {
      return {
        recipe: null,
        error: data.error,
        limitCode: data.code,
      };
    }

    if (error || data?.error) {
      // Fallback check in case Supabase FunctionsHttpError wrapped JSON body
      return {
        recipe: null,
        error: data?.error || "Could not save your Stack right now.",
      };
    }

    const item = data?.data || data?.recipe;
    return { recipe: item ? normalizeRecipe(item) : null, error: null };
  } catch (err) {
    console.warn("[stackService] saveStackAsRecipe error:", err);
    return { recipe: null, error: "Could not save your Stack right now." };
  }
}

export async function sendStackToShoppingList(
  layers: ResolvedStackLayer[],
  userId?: string | null
): Promise<boolean> {
  if (!userId || layers.length === 0) return false;
  const formatted = formatStackIngredientsForRecipe(layers);
  await saveShopWeekStartDate(getWeekStartDate(), userId);
  await appendRawIngredients(formatted, userId);
  return true;
}

export async function deleteSavedStack(
  recipeId: string | number,
  userId?: string | null
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    const { data, error } = await supabase.functions.invoke("get-recipes", {
      headers,
      body: { action: "delete_recipe", id: Number(recipeId) },
    });

    if (error || data?.error || !data?.deleted) {
      return {
        ok: false,
        error: data?.error || "Could not delete your Stack right now.",
      };
    }

    if (userId) {
      await AsyncStorage.removeItem(`@recipe_cache_${userId}`).catch(() => {});
    }
    return { ok: true, error: null };
  } catch (err) {
    console.warn("[stackService] deleteSavedStack error:", err);
    return { ok: false, error: "Could not delete your Stack right now." };
  }
}

export { createCustomRecipe };
