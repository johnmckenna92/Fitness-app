import { passesHardDietaryFilter } from "../services/recipeService";
import { Recipe } from "../types/database";

export interface SuperchargeChange {
  action: "boost" | "trim" | "swap" | "add";
  original: string;
  updated: string;
  reason: string;
}

export interface SuperchargeResult {
  available: boolean;
  unavailableReason?: string;
  changes: SuperchargeChange[];
  superchargedIngredients: string[];
  originalMacros: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
  };
  superchargedMacros: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
  };
  delta: {
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
  };
}

interface NutrientPer100g {
  kcal: number;
  protein: number;
  carbs: number;
  fats: number;
}

interface LeanProteinRule {
  keywords: string[];
  displayName: string;
  unit: "g" | "ml";
  per100: NutrientPer100g;
  maxGramsPerServing: number;
}

const LEAN_PROTEIN_RULES: LeanProteinRule[] = [
  { keywords: ["chicken breast"], displayName: "Chicken breast", unit: "g", per100: { kcal: 106, protein: 24.0, carbs: 0, fats: 1.1 }, maxGramsPerServing: 260 },
  { keywords: ["chicken thigh"], displayName: "Chicken thigh", unit: "g", per100: { kcal: 135, protein: 20.5, carbs: 0, fats: 5.8 }, maxGramsPerServing: 250 },
  { keywords: ["turkey breast", "turkey mince", "turkey"], displayName: "Lean turkey", unit: "g", per100: { kcal: 108, protein: 23.8, carbs: 0, fats: 1.4 }, maxGramsPerServing: 260 },
  { keywords: ["cod fillet", "cod"], displayName: "Cod fillet", unit: "g", per100: { kcal: 76, protein: 17.5, carbs: 0, fats: 0.7 }, maxGramsPerServing: 290 },
  { keywords: ["haddock"], displayName: "Haddock fillet", unit: "g", per100: { kcal: 77, protein: 18.0, carbs: 0, fats: 0.5 }, maxGramsPerServing: 290 },
  { keywords: ["sea bass", "seabass"], displayName: "Sea bass fillet", unit: "g", per100: { kcal: 124, protein: 20.0, carbs: 0, fats: 4.8 }, maxGramsPerServing: 260 },
  { keywords: ["king prawn", "prawn"], displayName: "King prawns", unit: "g", per100: { kcal: 71, protein: 16.5, carbs: 0.2, fats: 0.6 }, maxGramsPerServing: 280 },
  { keywords: ["tuna"], displayName: "Tuna", unit: "g", per100: { kcal: 108, protein: 25.0, carbs: 0, fats: 0.8 }, maxGramsPerServing: 220 },
  { keywords: ["salmon"], displayName: "Salmon fillet", unit: "g", per100: { kcal: 208, protein: 20.4, carbs: 0, fats: 13.6 }, maxGramsPerServing: 230 },
  { keywords: ["beef mince", "lean beef", "steak", "rump"], displayName: "Extra lean beef", unit: "g", per100: { kcal: 136, protein: 21.4, carbs: 0, fats: 5.0 }, maxGramsPerServing: 240 },
  { keywords: ["pork loin", "bacon medallion"], displayName: "Lean pork", unit: "g", per100: { kcal: 120, protein: 22.0, carbs: 0.2, fats: 3.3 }, maxGramsPerServing: 240 },
  { keywords: ["egg white"], displayName: "Liquid egg whites", unit: "ml", per100: { kcal: 52, protein: 10.9, carbs: 0.7, fats: 0.2 }, maxGramsPerServing: 350 },
  { keywords: ["skyr"], displayName: "Natural skyr", unit: "g", per100: { kcal: 63, protein: 11.0, carbs: 4.0, fats: 0.2 }, maxGramsPerServing: 320 },
  { keywords: ["greek yogurt", "greek yoghurt"], displayName: "0% Fat Greek yoghurt", unit: "g", per100: { kcal: 57, protein: 10.3, carbs: 4.0, fats: 0.2 }, maxGramsPerServing: 320 },
  { keywords: ["cottage cheese"], displayName: "Low-fat cottage cheese", unit: "g", per100: { kcal: 72, protein: 11.5, carbs: 3.1, fats: 1.5 }, maxGramsPerServing: 300 },
  { keywords: ["quark"], displayName: "Quark", unit: "g", per100: { kcal: 66, protein: 12.0, carbs: 3.8, fats: 0.2 }, maxGramsPerServing: 300 },
  { keywords: ["tofu"], displayName: "Extra-firm tofu", unit: "g", per100: { kcal: 132, protein: 15.0, carbs: 1.8, fats: 7.0 }, maxGramsPerServing: 280 },
  { keywords: ["tempeh"], displayName: "Tempeh", unit: "g", per100: { kcal: 192, protein: 19.0, carbs: 7.6, fats: 10.8 }, maxGramsPerServing: 240 },
  { keywords: ["edamame"], displayName: "Shelled edamame", unit: "g", per100: { kcal: 122, protein: 11.9, carbs: 8.9, fats: 5.2 }, maxGramsPerServing: 250 },
  { keywords: ["whey protein", "pea protein", "protein powder"], displayName: "Protein powder", unit: "g", per100: { kcal: 380, protein: 80.0, carbs: 6.0, fats: 4.0 }, maxGramsPerServing: 60 },
];

interface TrimRule {
  keywords: string[];
  unit: "g" | "ml";
  per100: NutrientPer100g;
  minGramsPerServing: number;
  maxTrimFraction: number;
}

const TRIM_RULES: TrimRule[] = [
  { keywords: ["olive oil", "rapeseed oil", "sesame oil", "vegetable oil", "sunflower oil", "coconut oil"], unit: "ml", per100: { kcal: 884, protein: 0, carbs: 0, fats: 100 }, minGramsPerServing: 2, maxTrimFraction: 0.75 },
  { keywords: ["butter", "ghee"], unit: "g", per100: { kcal: 717, protein: 0.8, carbs: 0.1, fats: 81 }, minGramsPerServing: 2, maxTrimFraction: 0.75 },
  { keywords: ["peanut butter", "almond butter", "tahini"], unit: "g", per100: { kcal: 590, protein: 24, carbs: 14, fats: 50 }, minGramsPerServing: 6, maxTrimFraction: 0.6 },
  { keywords: ["mayonnaise", "mayo"], unit: "g", per100: { kcal: 680, protein: 1, carbs: 1.5, fats: 75 }, minGramsPerServing: 5, maxTrimFraction: 0.7 },
  { keywords: ["coconut milk"], unit: "ml", per100: { kcal: 120, protein: 1.1, carbs: 2.5, fats: 11.5 }, minGramsPerServing: 30, maxTrimFraction: 0.55 },
  { keywords: ["cheddar", "feta", "mozzarella", "halloumi", "parmesan", "ricotta", "cream cheese", "goats cheese"], unit: "g", per100: { kcal: 300, protein: 18, carbs: 3, fats: 23 }, minGramsPerServing: 12, maxTrimFraction: 0.55 },
  { keywords: ["pesto", "hummus", "creme fraiche"], unit: "g", per100: { kcal: 360, protein: 5, carbs: 10, fats: 32 }, minGramsPerServing: 10, maxTrimFraction: 0.6 },
  { keywords: ["avocado"], unit: "g", per100: { kcal: 160, protein: 2, carbs: 8.5, fats: 14.7 }, minGramsPerServing: 20, maxTrimFraction: 0.6 },
  { keywords: ["walnut", "almond", "cashew", "pecan", "chia seed", "flaxseed", "pumpkin seed", "sunflower seed", "pine nut"], unit: "g", per100: { kcal: 580, protein: 18, carbs: 20, fats: 48 }, minGramsPerServing: 4, maxTrimFraction: 0.65 },
  { keywords: ["honey", "maple syrup", "sugar", "dark chocolate", "chocolate chip"], unit: "g", per100: { kcal: 380, protein: 2, carbs: 70, fats: 8 }, minGramsPerServing: 3, maxTrimFraction: 0.65 },
  { keywords: ["basmati rice", "jasmine rice", "white rice", "brown rice", "rice noodles", "rice vermicelli", "pasta", "spaghetti", "penne", "orzo", "couscous", "quinoa", "oats", "rolled oats", "porridge", "granola", "muesli"], unit: "g", per100: { kcal: 355, protein: 10, carbs: 74, fats: 2.5 }, minGramsPerServing: 20, maxTrimFraction: 0.5 },
  { keywords: ["tortilla", "wrap", "pitta", "pita", "bagel", "sourdough", "ciabatta", "bread", "rice cake", "oatcake", "cracker"], unit: "g", per100: { kcal: 270, protein: 8, carbs: 52, fats: 3 }, minGramsPerServing: 20, maxTrimFraction: 0.5 },
  { keywords: ["chickpea", "lentil", "kidney bean", "black bean", "butter bean", "cannellini"], unit: "g", per100: { kcal: 120, protein: 8, carbs: 20, fats: 0.8 }, minGramsPerServing: 50, maxTrimFraction: 0.5 },
  { keywords: ["new potato", "potato", "sweet potato"], unit: "g", per100: { kcal: 77, protein: 2, carbs: 17, fats: 0.1 }, minGramsPerServing: 60, maxTrimFraction: 0.5 },
];

interface AddInCandidate {
  qtyPerServing: number;
  unit: "g" | "ml";
  name: string;
  label: string;
  sweetCompatible: boolean;
  savouryCompatible: boolean;
  allergens: string[];
  added: NutrientPer100g;
}

const SAFE_ADD_INS: AddInCandidate[] = [
  { qtyPerServing: 150, unit: "ml", name: "Liquid egg whites", label: "Liquid egg whites", sweetCompatible: true, savouryCompatible: true, allergens: ["egg"], added: { kcal: 78, protein: 16, carbs: 1, fats: 0 } },
  { qtyPerServing: 150, unit: "g", name: "0% Fat Greek yoghurt", label: "0% Fat Greek yoghurt", sweetCompatible: true, savouryCompatible: true, allergens: ["milk", "dairy"], added: { kcal: 86, protein: 15, carbs: 6, fats: 0 } },
  { qtyPerServing: 150, unit: "g", name: "Low-fat cottage cheese", label: "Low-fat cottage cheese", sweetCompatible: false, savouryCompatible: true, allergens: ["milk", "dairy"], added: { kcal: 108, protein: 17, carbs: 5, fats: 2 } },
  { qtyPerServing: 120, unit: "g", name: "Extra-firm tofu", label: "Extra-firm tofu", sweetCompatible: false, savouryCompatible: true, allergens: ["soy"], added: { kcal: 158, protein: 18, carbs: 2, fats: 8 } },
  { qtyPerServing: 140, unit: "g", name: "Shelled edamame beans", label: "Shelled edamame beans", sweetCompatible: false, savouryCompatible: true, allergens: ["soy"], added: { kcal: 171, protein: 17, carbs: 12, fats: 7 } },
  { qtyPerServing: 25, unit: "g", name: "Unflavoured whey protein powder", label: "Unflavoured whey protein", sweetCompatible: true, savouryCompatible: false, allergens: ["milk", "dairy"], added: { kcal: 95, protein: 20, carbs: 2, fats: 1 } },
  { qtyPerServing: 25, unit: "g", name: "Unflavoured pea protein powder", label: "Unflavoured pea protein", sweetCompatible: true, savouryCompatible: true, allergens: [], added: { kcal: 95, protein: 20, carbs: 2, fats: 1 } },
];

interface ParsedIngredientLine {
  raw: string;
  qty: number;
  unit: "g" | "ml" | "tsp" | "tbsp" | "other";
  gramsApprox: number;
  name: string;
}

function parseIngredientLine(raw: string): ParsedIngredientLine | null {
  const trimmed = raw.trim();
  // Match "190g Cod fillet", "12ml Olive oil", "1 tsp Olive oil", "2 tbsp Honey", "180g Extra-firm tofu"
  const metricMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(g|ml)\b\s*(.+)$/i);
  if (metricMatch) {
    const qty = Number(metricMatch[1]);
    const unit = metricMatch[2].toLowerCase() as "g" | "ml";
    return { raw: trimmed, qty, unit, gramsApprox: qty, name: metricMatch[3].trim().replace(/^of\s+/i, "") };
  }
  const spoonMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(tsp|tbsp)\b\s*(.+)$/i);
  if (spoonMatch) {
    const qty = Number(spoonMatch[1]);
    const unit = spoonMatch[2].toLowerCase() as "tsp" | "tbsp";
    const gramsApprox = unit === "tbsp" ? qty * 15 : qty * 5;
    return { raw: trimmed, qty, unit, gramsApprox, name: spoonMatch[3].trim().replace(/^of\s+/i, "") };
  }
  return null;
}

function formatUpdatedIngredient(grams: number, unit: "g" | "ml", name: string): string {
  const rounded = Math.max(1, Math.round(grams));
  return `${rounded}${unit} ${name}`;
}

function isSweetRecipe(recipe: Pick<Recipe, "title" | "meal_types" | "tags">): boolean {
  const text = `${recipe.title || ""} ${(recipe.meal_types || []).join(" ")} ${(recipe.tags || []).join(" ")}`.toLowerCase();
  return /\b(oat|porridge|pancake|waffle|smoothie|shake|chia|pudding|yoghurt|yogurt|berry|chocolate|vanilla|banana|granola|flapjack|muffin|brownie|sweet)\b/.test(text);
}

export function superchargeCatalogueRecipe(
  recipe: Recipe,
  dietaryPreferences?: string | string[] | null,
  hardExclusions?: string[] | null
): SuperchargeResult {
  const servings = Math.max(1, Number(recipe.servings) || 1);
  const origCalories = Math.max(0, Math.round(Number(recipe.calories) || 0));
  const origProtein = Math.max(0, Math.round(Number(recipe.protein) || 0));
  const origCarbs = Math.max(0, Math.round(Number(recipe.carbs) || 0));
  const origFats = Math.max(0, Math.round(Number(recipe.fats) || 0));

  const originalMacros = {
    calories: origCalories,
    protein: origProtein,
    carbs: origCarbs,
    fats: origFats,
  };

  const rawIngredients = Array.isArray(recipe.ingredients)
    ? recipe.ingredients.map((i) => String(i).trim()).filter(Boolean)
    : [];

  if (rawIngredients.length === 0) {
    return {
      available: false,
      unavailableReason: "No ingredients available to supercharge.",
      changes: [],
      superchargedIngredients: rawIngredients,
      originalMacros,
      superchargedMacros: originalMacros,
      delta: { calories: 0, protein: 0, carbs: 0, fats: 0 },
    };
  }

  if (rawIngredients.length === 1 && !passesHardDietaryFilter(recipe, dietaryPreferences, hardExclusions)) {
    return {
      available: false,
      unavailableReason:
        "This single-ingredient recipe contains an ingredient on your exclusion list and cannot be supercharged.",
      changes: [],
      superchargedIngredients: rawIngredients,
      originalMacros,
      superchargedMacros: originalMacros,
      delta: { calories: 0, protein: 0, carbs: 0, fats: 0 },
    };
  }

  const nextIngredients = [...rawIngredients];
  const changes: SuperchargeChange[] = [];
  let addedKcal = 0;
  let addedProtein = 0;
  let addedCarbs = 0;
  let addedFats = 0;

  // Step 1A: Try scaling an existing lean protein source (+18g to +22g protein target)
  const targetProteinGain = 20;
  for (let idx = 0; idx < nextIngredients.length; idx++) {
    if (addedProtein >= 15) break;
    const parsed = parseIngredientLine(nextIngredients[idx]);
    if (!parsed) continue;
    const lowerName = parsed.name.toLowerCase();
    const rule = LEAN_PROTEIN_RULES.find((r) => r.keywords.some((kw) => lowerName.includes(kw)));
    if (!rule || rule.per100.protein <= 0) continue;

    const perServingGrams = parsed.gramsApprox / servings;
    const headroom = Math.max(0, rule.maxGramsPerServing - perServingGrams);
    if (headroom < 15) continue;

    const neededGrams = ((targetProteinGain - addedProtein) / rule.per100.protein) * 100;
    const boostPerServing = Math.min(headroom, Math.max(15, Math.round(neededGrams / 5) * 5));
    const gainP = (boostPerServing * rule.per100.protein) / 100;
    if (gainP < 5) continue;

    const newTotalGrams = parsed.gramsApprox + boostPerServing * servings;
    const updatedLine = formatUpdatedIngredient(newTotalGrams, rule.unit, parsed.name);

    const safeCheck = passesHardDietaryFilter(
      { ...recipe, ingredients: [updatedLine], allergens: [] } as Recipe,
      dietaryPreferences,
      hardExclusions
    );
    if (!safeCheck) continue;

    nextIngredients[idx] = updatedLine;
    addedKcal += (boostPerServing * rule.per100.kcal) / 100;
    addedProtein += gainP;
    addedCarbs += (boostPerServing * rule.per100.carbs) / 100;
    addedFats += (boostPerServing * rule.per100.fats) / 100;

    changes.push({
      action: "boost",
      original: parsed.raw,
      updated: updatedLine,
      reason: `+${Math.round(gainP)}g protein`,
    });
  }

  // Step 1B: If still < +15g protein, add a dietary-safe UK protein boost
  if (addedProtein < 15) {
    const sweet = isSweetRecipe(recipe);
    const compatible = SAFE_ADD_INS.filter((c) => (sweet ? c.sweetCompatible : c.savouryCompatible));
    const fallbackPool = compatible.length > 0 ? compatible : SAFE_ADD_INS;

    for (const candidate of fallbackPool) {
      const totalQty = Math.round(candidate.qtyPerServing * servings);
      const addLine = `${totalQty}${candidate.unit} ${candidate.name}`;
      const isSafe = passesHardDietaryFilter(
        {
          ...recipe,
          title: recipe.title,
          ingredients: [addLine],
          allergens: candidate.allergens,
        } as Recipe,
        dietaryPreferences,
        hardExclusions
      );
      if (!isSafe) continue;

      nextIngredients.push(addLine);
      addedKcal += candidate.added.kcal;
      addedProtein += candidate.added.protein;
      addedCarbs += candidate.added.carbs;
      addedFats += candidate.added.fats;

      changes.push({
        action: "add",
        original: "",
        updated: addLine,
        reason: `+${candidate.added.protein}g protein`,
      });
      break;
    }
  }

  if (addedProtein < 10) {
    return {
      available: false,
      unavailableReason: "No suitable high-protein boost matched your saved dietary exclusions.",
      changes: [],
      superchargedIngredients: rawIngredients,
      originalMacros,
      superchargedMacros: originalMacros,
      delta: { calories: 0, protein: 0, carbs: 0, fats: 0 },
    };
  }

  // Step 2: Trim fats/oils/carbs to hold calories within +-5% of original
  const maxAllowedDelta = Math.max(20, origCalories * 0.05);
  let netKcal = addedKcal;
  let netProtein = addedProtein;
  let netCarbs = addedCarbs;
  let netFats = addedFats;

  if (netKcal > maxAllowedDelta) {
    for (const rule of TRIM_RULES) {
      if (netKcal <= maxAllowedDelta * 0.5) break;
      for (let idx = 0; idx < nextIngredients.length; idx++) {
        if (netKcal <= maxAllowedDelta * 0.5) break;
        const parsed = parseIngredientLine(nextIngredients[idx]);
        if (!parsed) continue;
        const lowerName = parsed.name.toLowerCase();
        if (!rule.keywords.some((kw) => lowerName.includes(kw))) continue;

        const perServingGrams = parsed.gramsApprox / servings;
        const maxTrim = Math.min(
          perServingGrams - rule.minGramsPerServing,
          perServingGrams * rule.maxTrimFraction
        );
        if (maxTrim <= 1) continue;

        const neededGrams = (netKcal / rule.per100.kcal) * 100;
        const trimPerServing = Math.min(maxTrim, Math.max(1, Math.round(neededGrams)));
        const kcalSaved = (trimPerServing * rule.per100.kcal) / 100;
        if (kcalSaved < 10) continue;

        const newTotalGrams = Math.max(
          rule.minGramsPerServing * servings,
          parsed.gramsApprox - trimPerServing * servings
        );
        const updatedLine = formatUpdatedIngredient(newTotalGrams, rule.unit, parsed.name);

        nextIngredients[idx] = updatedLine;
        netKcal -= kcalSaved;
        netProtein -= (trimPerServing * rule.per100.protein) / 100;
        netCarbs -= (trimPerServing * rule.per100.carbs) / 100;
        netFats -= (trimPerServing * rule.per100.fats) / 100;

        changes.push({
          action: "trim",
          original: parsed.raw,
          updated: updatedLine,
          reason: `-${Math.round(kcalSaved)} kcal`,
        });
      }
    }
  }

  const finalCalories = Math.max(0, Math.round(origCalories + netKcal));
  const finalProtein = Math.max(0, Math.round(origProtein + netProtein));
  const finalCarbs = Math.max(0, Math.round(origCarbs + netCarbs));
  const finalFats = Math.max(0, Math.round(origFats + netFats));

  return {
    available: true,
    changes,
    superchargedIngredients: nextIngredients,
    originalMacros,
    superchargedMacros: {
      calories: finalCalories,
      protein: finalProtein,
      carbs: finalCarbs,
      fats: finalFats,
    },
    delta: {
      calories: finalCalories - origCalories,
      protein: finalProtein - origProtein,
      carbs: finalCarbs - origCarbs,
      fats: finalFats - origFats,
    },
  };
}

