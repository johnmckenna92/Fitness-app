/// <reference types="node" />

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type MealType = "Breakfast" | "Lunch" | "Dinner" | "Snack";

export interface NutritionPer100g {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  saturated_fats: number;
  cholesterol: number;
  sodium: number;
  fiber: number;
  sugar: number;
}

export interface UkIngredientEntry {
  name: string;
  category: "meat" | "poultry" | "fish" | "shellfish" | "dairy" | "egg" | "honey" | "plant";
  allergens: string[];
  per100g: NutritionPer100g;
}

export interface RecipeIngredientInput {
  id: string;
  grams: number;
  quantityLabel: string;
  displayName?: string;
}

export interface RecipeInput {
  slug: string;
  title: string;
  description: string;
  meal_types: MealType[];
  servings: number;
  prep_mins: number;
  cook_mins: number;
  ingredients: RecipeIngredientInput[];
  instructions: string[];
  extraTags?: string[];
}

const SUPABASE_STORAGE_BASE =
  "https://mdhacslestacihqwohop.supabase.co/storage/v1/object/public/recipe-images";

const VALID_MEAL_TYPES = new Set<MealType>(["Breakfast", "Lunch", "Dinner", "Snack"]);

const US_SPELLING_RULES: { pattern: RegExp; suggestion: string }[] = [
  { pattern: /\byogurt\b/i, suggestion: "yoghurt" },
  { pattern: /\bcilantro\b/i, suggestion: "coriander" },
  { pattern: /\bzucchini\b/i, suggestion: "courgette" },
  { pattern: /\beggplant\b/i, suggestion: "aubergine" },
  { pattern: /\barugula\b/i, suggestion: "rocket" },
  { pattern: /\bscallions?\b/i, suggestion: "spring onions" },
  { pattern: /\bflavor(s|ed|ing)?\b/i, suggestion: "flavour" },
  { pattern: /\bfiber\b/i, suggestion: "fibre" },
  { pattern: /\bskillet\b/i, suggestion: "frying pan" },
  { pattern: /\bbroil\b/i, suggestion: "grill" },
  { pattern: /\b(\d+|\d+\.\d+)\s?(oz|lbs?|cups?)\b/i, suggestion: "metric g/ml" },
];

function loadIngredients(): Record<string, UkIngredientEntry> {
  const raw = fs.readFileSync(path.join(__dirname, "ukIngredients.json"), "utf8");
  return JSON.parse(raw) as Record<string, UkIngredientEntry>;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function assertUkText(text: string, context: string): void {
  for (const rule of US_SPELLING_RULES) {
    if (rule.pattern.test(text)) {
      throw new Error(
        `UK spelling/unit violation in ${context}: matched ${rule.pattern} (use "${rule.suggestion}"). Text: "${text}"`
      );
    }
  }
}

function sqlString(val: string | null): string {
  if (val === null) return "NULL";
  return `'${val.replace(/'/g, "''")}'`;
}

function sqlTextArray(items: string[]): string {
  if (items.length === 0) return "ARRAY[]::text[]";
  return `ARRAY[${items.map((item) => sqlString(item)).join(", ")}]::text[]`;
}

function sqlJsonb(val: unknown): string {
  return `${sqlString(JSON.stringify(val))}::jsonb`;
}

export interface CompiledRecipe {
  slug: string;
  title: string;
  description: string;
  meal_types: MealType[];
  allergens: string[];
  tags: string[];
  ingredients: string[];
  ingredient_quantities: string[];
  instructions: string[];
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  saturated_fats: number;
  cholesterol: number;
  sodium: number;
  fiber: number;
  sugar: number;
  servings: number;
  prep_time: string;
  cook_time: string;
  total_time: string;
  image_url: string;
  images: string[];
}

export function compileRecipe(
  recipe: RecipeInput,
  catalog: Record<string, UkIngredientEntry>
): CompiledRecipe {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(recipe.slug)) {
    throw new Error(`Invalid kebab-case slug: "${recipe.slug}"`);
  }
  if (!recipe.title.trim()) throw new Error(`Missing title for ${recipe.slug}`);
  if (!recipe.description.trim()) throw new Error(`Missing description for ${recipe.slug}`);
  if (!Number.isFinite(recipe.servings) || recipe.servings < 1) {
    throw new Error(`Invalid servings (${recipe.servings}) for ${recipe.slug}`);
  }
  if (recipe.prep_mins < 0 || recipe.cook_mins < 0) {
    throw new Error(`Invalid prep/cook mins for ${recipe.slug}`);
  }
  if (!Array.isArray(recipe.meal_types) || recipe.meal_types.length === 0) {
    throw new Error(`Missing meal_types for ${recipe.slug}`);
  }
  for (const mt of recipe.meal_types) {
    if (!VALID_MEAL_TYPES.has(mt)) {
      throw new Error(`Invalid meal_type "${mt}" for ${recipe.slug}`);
    }
  }
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) {
    throw new Error(`Missing ingredients for ${recipe.slug}`);
  }
  if (!Array.isArray(recipe.instructions) || recipe.instructions.length === 0) {
    throw new Error(`Missing instructions for ${recipe.slug}`);
  }

  assertUkText(recipe.title, `${recipe.slug}.title`);
  assertUkText(recipe.description, `${recipe.slug}.description`);
  recipe.instructions.forEach((step, idx) =>
    assertUkText(step, `${recipe.slug}.instructions[${idx}]`)
  );

  const totals: NutritionPer100g = {
    calories: 0,
    protein: 0,
    carbs: 0,
    fats: 0,
    saturated_fats: 0,
    cholesterol: 0,
    sodium: 0,
    fiber: 0,
    sugar: 0,
  };

  const allergenSet = new Set<string>();
  const categories = new Set<UkIngredientEntry["category"]>();
  const ingredientQuantities: string[] = [];

  for (const item of recipe.ingredients) {
    const entry = catalog[item.id];
    if (!entry) {
      throw new Error(`Unknown UK ingredient id "${item.id}" in ${recipe.slug}`);
    }
    if (!Number.isFinite(item.grams) || item.grams <= 0) {
      throw new Error(`Invalid grams (${item.grams}) for "${item.id}" in ${recipe.slug}`);
    }
    assertUkText(item.quantityLabel, `${recipe.slug}.ingredients[${item.id}].quantityLabel`);

    const factor = item.grams / 100;
    totals.calories += entry.per100g.calories * factor;
    totals.protein += entry.per100g.protein * factor;
    totals.carbs += entry.per100g.carbs * factor;
    totals.fats += entry.per100g.fats * factor;
    totals.saturated_fats += entry.per100g.saturated_fats * factor;
    totals.cholesterol += entry.per100g.cholesterol * factor;
    totals.sodium += entry.per100g.sodium * factor;
    totals.fiber += entry.per100g.fiber * factor;
    totals.sugar += entry.per100g.sugar * factor;

    for (const allergen of entry.allergens) {
      allergenSet.add(allergen);
    }
    categories.add(entry.category);

    const display = item.displayName?.trim() || entry.name;
    assertUkText(display, `${recipe.slug}.ingredients[${item.id}].displayName`);
    ingredientQuantities.push(`${item.quantityLabel} ${display}`);
  }
  const s = recipe.servings;
  const calories = Math.round(totals.calories / s);
  const protein = round1(totals.protein / s);
  const carbs = round1(totals.carbs / s);
  const fats = round1(totals.fats / s);
  const saturated_fats = round1(totals.saturated_fats / s);
  const cholesterol = Math.round(totals.cholesterol / s);
  const sodium = Math.round(totals.sodium / s);
  const fiber = round1(totals.fiber / s);
  const sugar = round1(totals.sugar / s);

  const allergens = Array.from(allergenSet).sort();
  const hasMeatOrPoultry = categories.has("meat") || categories.has("poultry");
  const hasFishOrShellfish = categories.has("fish") || categories.has("shellfish");
  const hasDairyOrEggOrHoney =
    categories.has("dairy") || categories.has("egg") || categories.has("honey");

  const tagSet = new Set<string>(["UK Kitchen"]);
  if (!hasMeatOrPoultry && !hasFishOrShellfish && !hasDairyOrEggOrHoney) {
    tagSet.add("Vegan");
    tagSet.add("Vegetarian");
  } else if (!hasMeatOrPoultry && !hasFishOrShellfish) {
    tagSet.add("Vegetarian");
  } else if (!hasMeatOrPoultry && hasFishOrShellfish) {
    tagSet.add("Pescatarian");
  }

  if (!allergenSet.has("gluten")) tagSet.add("Gluten-Free");
  if (!allergenSet.has("milk")) tagSet.add("Dairy-Free");
  if (!allergenSet.has("nuts") && !allergenSet.has("peanuts")) tagSet.add("Nut-Free");
  if (!allergenSet.has("eggs")) tagSet.add("Egg-Free");
  if (!allergenSet.has("fish") && !allergenSet.has("crustaceans") && !allergenSet.has("molluscs")) {
    tagSet.add("Fish & Shellfish-Free");
  }
  if (!allergenSet.has("soybeans")) tagSet.add("Soy-Free");

  if (protein >= 25 || (calories > 0 && (protein * 4) / calories >= 0.28)) {
    tagSet.add("High-Protein");
  }
  if (carbs <= 20) tagSet.add("Low-Carb");

  const totalMins = Math.round(recipe.prep_mins + recipe.cook_mins);
  if (totalMins <= 30) tagSet.add("Under 30 Mins");
  if (totalMins <= 15) tagSet.add("Quick & Easy");

  for (const extra of recipe.extraTags || []) {
    if (extra.trim()) tagSet.add(extra.trim());
  }

  const imageUrl = `${SUPABASE_STORAGE_BASE}/${recipe.slug}.webp`;

  return {
    slug: recipe.slug,
    title: recipe.title.trim(),
    description: recipe.description.trim(),
    meal_types: recipe.meal_types,
    allergens,
    tags: Array.from(tagSet),
    ingredients: ingredientQuantities,
    ingredient_quantities: ingredientQuantities,
    instructions: recipe.instructions.map((step) => step.trim()),
    calories,
    protein,
    carbs,
    fats,
    saturated_fats,
    cholesterol,
    sodium,
    fiber,
    sugar,
    servings: recipe.servings,
    prep_time: `${Math.round(recipe.prep_mins)} mins`,
    cook_time: `${Math.round(recipe.cook_mins)} mins`,
    total_time: `${totalMins} mins`,
    image_url: imageUrl,
    images: [imageUrl],
  };
}



export function buildUpsertSql(recipes: CompiledRecipe[]): string {
  const seenSlugs = new Set<string>();
  const rows = recipes.map((r) => {
    if (seenSlugs.has(r.slug)) {
      throw new Error(`Duplicate slug detected in batch: "${r.slug}"`);
    }
    seenSlugs.add(r.slug);

    return `  (
    ${sqlString(r.slug)},
    'macrostack_catalog',
    'public',
    false,
    'approved',
    ${sqlString(r.title)},
    ${sqlString(r.description)},
    ${sqlJsonb(r.images)},
    ${sqlTextArray(r.tags)},
    ${sqlTextArray(r.meal_types)},
    ${sqlTextArray(r.allergens)},
    ${sqlJsonb(r.ingredients)},
    ${sqlJsonb(r.ingredient_quantities)},
    ${sqlJsonb(r.instructions)},
    ${r.calories},
    ${r.fats},
    ${r.saturated_fats},
    ${r.cholesterol},
    ${r.sodium},
    ${r.carbs},
    ${r.fiber},
    ${r.sugar},
    ${r.protein},
    ${r.servings},
    ${sqlString(r.cook_time)},
    ${sqlString(r.prep_time)},
    ${sqlString(r.total_time)},
    ${sqlString(r.image_url)},
    'webp',
    false
  )`;
  });

  return `-- Auto-generated by scripts/recipes/generateSeedSql.ts
-- Do NOT edit macros/allergens by hand; regenerate from source JSON.
BEGIN;

INSERT INTO public.recipes (
  slug,
  source,
  visibility,
  is_community,
  moderation_status,
  title,
  description,
  images,
  tags,
  meal_types,
  allergens,
  ingredients,
  ingredient_quantities,
  instructions,
  calories,
  fats,
  saturated_fats,
  cholesterol,
  sodium,
  carbs,
  fiber,
  sugar,
  protein,
  servings,
  cook_time,
  prep_time,
  total_time,
  image_url,
  image_type,
  has_valid_image
)
VALUES
${rows.join(",\n")}
ON CONFLICT (slug) WHERE slug IS NOT NULL DO UPDATE SET
  source = EXCLUDED.source,
  visibility = EXCLUDED.visibility,
  is_community = EXCLUDED.is_community,
  moderation_status = EXCLUDED.moderation_status,
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  images = EXCLUDED.images,
  tags = EXCLUDED.tags,
  meal_types = EXCLUDED.meal_types,
  allergens = EXCLUDED.allergens,
  ingredients = EXCLUDED.ingredients,
  ingredient_quantities = EXCLUDED.ingredient_quantities,
  instructions = EXCLUDED.instructions,
  calories = EXCLUDED.calories,
  fats = EXCLUDED.fats,
  saturated_fats = EXCLUDED.saturated_fats,
  cholesterol = EXCLUDED.cholesterol,
  sodium = EXCLUDED.sodium,
  carbs = EXCLUDED.carbs,
  fiber = EXCLUDED.fiber,
  sugar = EXCLUDED.sugar,
  protein = EXCLUDED.protein,
  servings = EXCLUDED.servings,
  cook_time = EXCLUDED.cook_time,
  prep_time = EXCLUDED.prep_time,
  total_time = EXCLUDED.total_time,
  image_url = EXCLUDED.image_url,
  image_type = EXCLUDED.image_type,
  has_valid_image = EXCLUDED.has_valid_image;

COMMIT;
`;
}

function runCli(): void {
  const args = process.argv.slice(2);
  const catalog = loadIngredients();

  if (args.includes("--smoke-test")) {
    const sample: RecipeInput = {
      slug: "high-protein-berry-skyr-porridge",
      title: "High-Protein Berry & Skyr Porridge",
      description:
        "Creamy British rolled oats simmered with semi-skimmed milk, folded through natural Icelandic skyr and topped with fresh blueberries.",
      meal_types: ["Breakfast"],
      servings: 1,
      prep_mins: 3,
      cook_mins: 6,
      ingredients: [
        { id: "rolled_oats", grams: 50, quantityLabel: "50g" },
        { id: "milk_semi_skimmed", grams: 200, quantityLabel: "200ml" },
        { id: "skyr_natural", grams: 150, quantityLabel: "150g" },
        { id: "blueberries", grams: 60, quantityLabel: "60g" },
        { id: "honey", grams: 10, quantityLabel: "10g (2 tsp)" },
      ],
      instructions: [
        "Simmer the rolled oats and semi-skimmed milk in a saucepan over medium heat for 5-6 minutes, stirring regularly.",
        "Remove from the heat and stir through half the natural skyr.",
        "Spoon into a bowl, top with the remaining skyr, blueberries, and a drizzle of clear honey.",
      ],
      extraTags: ["British Classic"],
    };

    const compiled = compileRecipe(sample, catalog);
    const sql = buildUpsertSql([compiled]);
    console.log("=== SMOKE TEST COMPILED RECIPE ===");
    console.log(
      JSON.stringify(
        {
          slug: compiled.slug,
          calories: compiled.calories,
          protein: compiled.protein,
          carbs: compiled.carbs,
          fats: compiled.fats,
          allergens: compiled.allergens,
          tags: compiled.tags,
          total_time: compiled.total_time,
          image_url: compiled.image_url,
        },
        null,
        2
      )
    );
    console.log("\n=== SMOKE TEST SQL PREVIEW (truncated) ===");
    console.log(sql.slice(0, 900) + "\n...");
    return;
  }

  if (args.length < 2) {
    console.error(
      "Usage:\n  node --experimental-strip-types scripts/recipes/generateSeedSql.ts --smoke-test\n  node --experimental-strip-types scripts/recipes/generateSeedSql.ts <input.json> <output.sql>"
    );
    process.exit(1);
  }

  const [inputPath, outputPath] = args;
  const rawRecipes = JSON.parse(fs.readFileSync(path.resolve(inputPath), "utf8")) as RecipeInput[];
  const compiled = rawRecipes.map((r) => compileRecipe(r, catalog));
  const sql = buildUpsertSql(compiled);
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(path.resolve(outputPath), sql, "utf8");
  console.log(`Generated ${compiled.length} recipes -> ${outputPath}`);
}

runCli();
