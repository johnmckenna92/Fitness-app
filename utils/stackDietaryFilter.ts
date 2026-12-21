import { StackIngredient, StackLayerSlot } from "../constants/stackCatalogue";
import { passesHardDietaryFilter } from "../services/recipeService";

/**
 * Filters modular Stack ingredients using the exact same UK Top-14 allergen,
 * dietary preference, and hard_exclusions engine used by the main recipe catalogue.
 */
export function isStackIngredientEligible(
  ingredient: StackIngredient,
  dietaryPreferences?: string | string[] | null,
  hardExclusions?: string[] | null
): boolean {
  const pseudoRecipe = {
    id: ingredient.id,
    title: ingredient.name,
    name: ingredient.name,
    tags: ingredient.dietaryTags,
    allergens: ingredient.allergens,
    ingredients: [ingredient.name, ...ingredient.keywords],
    images: [],
    calories: ingredient.per100g.calories,
    protein: ingredient.per100g.protein,
    carbs: ingredient.per100g.carbs,
    fats: ingredient.per100g.fats,
  };

  return passesHardDietaryFilter(
    pseudoRecipe,
    dietaryPreferences,
    hardExclusions
  );
}

export function filterEligibleStackCatalogue(
  catalogue: StackIngredient[],
  dietaryPreferences?: string | string[] | null,
  hardExclusions?: string[] | null
): StackIngredient[] {
  return catalogue.filter((item) =>
    isStackIngredientEligible(item, dietaryPreferences, hardExclusions)
  );
}

/**
 * Resolves a lighter or higher-protein swap strictly within the user's allergen-safe pool.
 * Follows up to 3 hops if an intermediate swap is excluded, or returns null if unsafe.
 */
export function resolveSafeSwap(
  currentId: string,
  direction: "lighter" | "higher_protein",
  eligibleById: Map<string, StackIngredient>,
  allById: Map<string, StackIngredient>
): StackIngredient | null {
  let cursor = allById.get(currentId);
  const visited = new Set<string>([currentId]);

  for (let hop = 0; hop < 3 && cursor; hop++) {
    const nextId =
      direction === "lighter" ? cursor.lighterSwapId : cursor.higherProteinSwapId;
    if (!nextId || visited.has(nextId)) return null;
    visited.add(nextId);

    const eligible = eligibleById.get(nextId);
    if (eligible) return eligible;

    cursor = allById.get(nextId);
  }
  return null;
}

export function getEligibleForArchetypeAndSlot(
  eligibleCatalogue: StackIngredient[],
  archetype: StackIngredient["archetypes"][number],
  slot: StackLayerSlot
): StackIngredient[] {
  return eligibleCatalogue.filter(
    (item) => item.archetypes.includes(archetype) && item.slot === slot
  );
}
