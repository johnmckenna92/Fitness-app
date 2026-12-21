import {
  computeIngredientMacros,
  ResolvedStackLayer,
  StackIngredient,
  StackLayerSlot,
  StackMacroTotals,
  StackSelectionItem,
  sumStackMacros,
} from "../constants/stackCatalogue";
import { resolveSafeSwap } from "./stackDietaryFilter";

export interface StackBudgetTarget {
  calories: number;
  protein?: number;
  carbs?: number;
  fats?: number;
}

export interface StackSwapApplied {
  slot: StackLayerSlot;
  fromName: string;
  toName: string;
  kcalSaved: number;
}

export interface StackTrimApplied {
  slot: StackLayerSlot;
  name: string;
  fromGrams: number;
  toGrams: number;
  kcalSaved: number;
}

export interface StackSolveResult {
  fittedSelection: StackSelectionItem[];
  fittedLayers: ResolvedStackLayer[];
  beforeTotals: StackMacroTotals;
  afterTotals: StackMacroTotals;
  swapsApplied: StackSwapApplied[];
  trimsApplied: StackTrimApplied[];
  weightAdjustments: number;
  caloriesSaved: number;
  proteinDelta: number;
  fitsBudget: boolean;
  summaryText: string;
}

const SWAP_PRIORITY_SLOTS: StackLayerSlot[] = [
  "sauce",
  "cheese_or_rich",
  "base",
  "side_or_topper",
  "protein",
  "veg_or_fruit",
];

const TRIM_PRIORITY_SLOTS: StackLayerSlot[] = [
  "side_or_topper",
  "cheese_or_rich",
  "sauce",
  "base",
  "veg_or_fruit",
  "protein",
];

export function resolveSelectionLayers(
  selection: StackSelectionItem[],
  byId: Map<string, StackIngredient>,
  fallbackById?: Map<string, StackIngredient>
): ResolvedStackLayer[] {
  const layers: ResolvedStackLayer[] = [];
  for (const item of selection) {
    const ing = byId.get(item.ingredientId) ?? fallbackById?.get(item.ingredientId);
    if (!ing) continue;
    const macros = computeIngredientMacros(ing, item.grams);
    layers.push({
      slot: item.slot,
      ingredient: ing,
      grams: item.grams,
      ...macros,
    });
  }
  return layers;
}

/**
 * Deterministic 2-pass "Fit My Limits" solver (0ms, zero external API calls).
 */
export function fitStackToBudget(
  currentSelection: StackSelectionItem[],
  budget: StackBudgetTarget,
  eligibleCatalogue: StackIngredient[],
  allCatalogue: StackIngredient[]
): StackSolveResult {
  const eligibleById = new Map(eligibleCatalogue.map((i) => [i.id, i]));
  const allById = new Map(allCatalogue.map((i) => [i.id, i]));

  const working: StackSelectionItem[] = currentSelection.map((s) => ({ ...s }));
  const beforeLayers = resolveSelectionLayers(working, eligibleById, allById);
  const beforeTotals = sumStackMacros(beforeLayers);
  const originalBySlot = new Map<
    StackLayerSlot,
    { ingredient: StackIngredient; grams: number; calories: number }
  >();
  for (const layer of beforeLayers) {
    originalBySlot.set(layer.slot, {
      ingredient: layer.ingredient,
      grams: layer.grams,
      calories: layer.calories,
    });
  }

  let weightAdjustments = 0;

  const getTotals = () => sumStackMacros(resolveSelectionLayers(working, eligibleById, allById));

  // Pass 1: Allergen-safe lighter swaps (follow lighter chain while over budget)
  if (getTotals().calories > budget.calories) {
    for (const slot of SWAP_PRIORITY_SLOTS) {
      if (getTotals().calories <= budget.calories) break;
      const idx = working.findIndex((w) => w.slot === slot);
      if (idx === -1) continue;

      let hops = 0;
      while (getTotals().calories > budget.calories && hops < 3) {
        hops += 1;
        const currentIng =
          eligibleById.get(working[idx].ingredientId) ??
          allById.get(working[idx].ingredientId);
        if (!currentIng) break;

        const swapIng = resolveSafeSwap(currentIng.id, "lighter", eligibleById, allById);
        if (!swapIng) break;

        const currentMacros = computeIngredientMacros(currentIng, working[idx].grams);
        const nextGrams = Math.min(
          swapIng.maxG,
          Math.max(swapIng.minG, swapIng.portionG)
        );
        const swapMacros = computeIngredientMacros(swapIng, nextGrams);

        if (swapMacros.calories >= currentMacros.calories) break;
        working[idx] = {
          slot,
          ingredientId: swapIng.id,
          grams: nextGrams,
        };
      }
    }
  }

  // Pass 2: Deterministic gram scaling down if still above calorie ceiling
  let safetyCounter = 0;
  while (getTotals().calories > budget.calories && safetyCounter < 60) {
    safetyCounter += 1;
    let adjustedThisRound = false;

    for (const slot of TRIM_PRIORITY_SLOTS) {
      if (getTotals().calories <= budget.calories) break;
      const idx = working.findIndex((w) => w.slot === slot);
      if (idx === -1) continue;

      const ing =
        eligibleById.get(working[idx].ingredientId) ??
        allById.get(working[idx].ingredientId);
      if (!ing) continue;

      const step = Math.max(5, ing.stepG);
      if (working[idx].grams - step >= ing.minG) {
        working[idx].grams -= step;
        weightAdjustments += 1;
        adjustedThisRound = true;
      }
    }

    if (!adjustedThisRound) break;
  }

  // Pass 3: If protein target is provided and we are under protein with spare calories,
  // boost protein layer within [minG..maxG] and remaining calorie headroom.
  if (budget.protein && budget.protein > 0) {
    const proteinIdx = working.findIndex((w) => w.slot === "protein");
    if (proteinIdx !== -1) {
      const protIng =
        eligibleById.get(working[proteinIdx].ingredientId) ??
        allById.get(working[proteinIdx].ingredientId);
      if (protIng) {
        let guard = 0;
        while (guard < 12) {
          guard += 1;
          const totals = getTotals();
          if (totals.protein >= budget.protein) break;
          const step = Math.max(5, protIng.stepG);
          if (working[proteinIdx].grams + step > protIng.maxG) break;

          const extra = computeIngredientMacros(protIng, step);
          if (totals.calories + extra.calories > budget.calories) break;

          working[proteinIdx].grams += step;
          weightAdjustments += 1;
        }
      }
    }
  }

  const fittedLayers = resolveSelectionLayers(working, eligibleById, allById);
  const afterTotals = sumStackMacros(fittedLayers);

  // Compute one net diff per slot (original -> final), never exposing intermediate items
  const swapsApplied: StackSwapApplied[] = [];
  const trimsApplied: StackTrimApplied[] = [];
  for (const finalLayer of fittedLayers) {
    const orig = originalBySlot.get(finalLayer.slot);
    if (!orig) continue;
    const netSaved = Math.max(0, orig.calories - finalLayer.calories);
    if (orig.ingredient.id !== finalLayer.ingredient.id) {
      swapsApplied.push({
        slot: finalLayer.slot,
        fromName: orig.ingredient.name,
        toName: finalLayer.ingredient.name,
        kcalSaved: netSaved,
      });
    } else if (orig.grams !== finalLayer.grams && netSaved > 0) {
      trimsApplied.push({
        slot: finalLayer.slot,
        name: finalLayer.ingredient.name,
        fromGrams: orig.grams,
        toGrams: finalLayer.grams,
        kcalSaved: netSaved,
      });
    }
  }

  const caloriesSaved = Math.max(0, beforeTotals.calories - afterTotals.calories);
  const proteinDelta = afterTotals.protein - beforeTotals.protein;
  const fitsBudget = afterTotals.calories <= budget.calories;
  const changeCount = swapsApplied.length + trimsApplied.length;

  let summaryText = "Already within your macro budget.";
  if (changeCount > 0 && caloriesSaved > 0) {
    summaryText = `${changeCount} ${changeCount === 1 ? "swap" : "swaps"} applied · Saved ${caloriesSaved.toLocaleString("en-GB")} kcal`;
  } else if (weightAdjustments > 0 && proteinDelta > 0) {
    summaryText = `Boosted protein by +${proteinDelta}g inside your calorie budget`;
  } else if (!fitsBudget) {
    summaryText = `Reduced by ${caloriesSaved.toLocaleString("en-GB")} kcal (at minimum portions)`;
  }

  return {
    fittedSelection: working,
    fittedLayers,
    beforeTotals,
    afterTotals,
    swapsApplied,
    trimsApplied,
    weightAdjustments,
    caloriesSaved,
    proteinDelta,
    fitsBudget,
    summaryText,
  };
}
