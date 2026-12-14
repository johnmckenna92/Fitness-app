import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

interface BatchIngredient {
  id: string;
  grams: number;
  quantityLabel: string;
}

interface BatchRecipe {
  slug: string;
  title: string;
  description?: string;
  meal_types: string[];
  tags?: string[];
  allergens?: string[];
  servings?: number;
  prep_mins?: number;
  cook_mins?: number;
  ingredients: BatchIngredient[];
}

interface IngredientEntry {
  name: string;
  category?: string;
  allergens?: string[];
  per100g?: {
    calories?: number;
    protein?: number;
    carbs?: number;
    fats?: number;
    fiber?: number;
  };
}

interface CachedEmbedding {
  slug: string;
  model: string;
  dimensions: number;
  embedding: number[];
  generatedAt: string;
}

const BATCH_FILES = [
  '01_breakfast',
  '02_lunch',
  '03_dinner',
  '04_snack',
] as const;

const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIMENSIONS = 1536;
const FAIL_FAST_STATUSES = new Set([401, 402, 403, 404, 429]);

function loadEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

interface CliOptions {
  dryRun: boolean;
  force: boolean;
  emitSqlOnly: boolean;
  limit: number;
  batch?: string;
  slug?: string;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    force: false,
    emitSqlOnly: false,
    limit: 1,
  };

  for (const arg of argv) {
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--emit-sql-only') {
      opts.emitSqlOnly = true;
    } else if (arg.startsWith('--limit=')) {
      const parsed = Number.parseInt(arg.slice('--limit='.length), 10);
      if (!Number.isFinite(parsed) || parsed < 1) {
        throw new Error(`Invalid --limit value: ${arg}`);
      }
      opts.limit = parsed;
    } else if (arg.startsWith('--batch=')) {
      opts.batch = arg.slice('--batch='.length).trim();
    } else if (arg.startsWith('--slug=')) {
      opts.slug = arg.slice('--slug='.length).trim();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function computePerServingMacros(
  recipe: BatchRecipe,
  ingredientMap: Record<string, IngredientEntry>
): {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber: number;
  allergens: string[];
  ingredientNames: string[];
} {
  const servings = Math.max(1, Number(recipe.servings) || 1);
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fats = 0;
  let fiber = 0;
  const allergenSet = new Set<string>(recipe.allergens ?? []);
  const ingredientNames: string[] = [];

  for (const item of recipe.ingredients) {
    const entry = ingredientMap[item.id];
    ingredientNames.push(entry?.name ?? item.id.replace(/_/g, ' '));
    for (const a of entry?.allergens ?? []) {
      if (a) allergenSet.add(a);
    }
    const factor = (Number(item.grams) || 0) / 100 / servings;
    const p = entry?.per100g;
    if (p) {
      calories += (p.calories ?? 0) * factor;
      protein += (p.protein ?? 0) * factor;
      carbs += (p.carbs ?? 0) * factor;
      fats += (p.fats ?? 0) * factor;
      fiber += (p.fiber ?? 0) * factor;
    }
  }

  return {
    calories: Math.round(calories),
    protein: Math.round(protein),
    carbs: Math.round(carbs),
    fats: Math.round(fats),
    fiber: Math.round(fiber),
    allergens: [...allergenSet].sort(),
    ingredientNames,
  };
}

function buildEmbeddingText(
  recipe: BatchRecipe,
  ingredientMap: Record<string, IngredientEntry>
): string {
  const macros = computePerServingMacros(recipe, ingredientMap);
  const mealTypes = (recipe.meal_types ?? []).join(', ') || 'General';
  const tags = (recipe.tags ?? []).join(', ') || 'None';
  const allergens = macros.allergens.length > 0 ? macros.allergens.join(', ') : 'None';
  const ingredients = macros.ingredientNames.join(', ');

  return [
    `Title: ${recipe.title}`,
    `Description: ${recipe.description?.trim() || 'None'}`,
    `Meal Types: ${mealTypes}`,
    `Tags: ${tags}`,
    `Allergens: ${allergens}`,
    `Ingredients: ${ingredients}`,
    `Per Serving Macros: ${macros.calories} kcal, ${macros.protein}g protein, ${macros.carbs}g carbs, ${macros.fats}g fats, ${macros.fiber}g fibre`,
  ].join('\n');
}

function validateAndNormaliseVector(values: unknown): number[] {
  if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Expected ${EMBEDDING_DIMENSIONS}-dim vector, received ${Array.isArray(values) ? values.length : typeof values}`
    );
  }

  const vec: number[] = new Array(EMBEDDING_DIMENSIONS);
  let magSq = 0;
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i += 1) {
    const val = Number(values[i]);
    if (!Number.isFinite(val)) {
      throw new Error(`Non-finite embedding value at index ${i}`);
    }
    vec[i] = val;
    magSq += val * val;
  }

  const norm = Math.sqrt(magSq);
  if (norm === 0 || !Number.isFinite(norm)) {
    throw new Error('Zero-norm embedding vector cannot be L2-normalised');
  }

  for (let i = 0; i < EMBEDDING_DIMENSIONS; i += 1) {
    vec[i] = vec[i] / norm;
  }
  return vec;
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function emitSeedSql(
  allRecipes: BatchRecipe[],
  cacheDir: string,
  sqlOutPath: string
): number {
  const statements: string[] = [];
  let embeddedCount = 0;

  for (const recipe of allRecipes) {
    const cachePath = path.join(cacheDir, `${recipe.slug}.json`);
    if (!fs.existsSync(cachePath)) continue;
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as CachedEmbedding;
    const normalised = validateAndNormaliseVector(cached.embedding);
    const vectorLiteral = `[${normalised.join(',')}]`;
    statements.push(
      `UPDATE public.recipes\nSET embedding = '${vectorLiteral}'::extensions.vector(${EMBEDDING_DIMENSIONS})\nWHERE slug = '${escapeSqlLiteral(recipe.slug)}' AND source = 'macrostack_catalog';`
    );
    embeddedCount += 1;
  }

  fs.mkdirSync(path.dirname(sqlOutPath), { recursive: true });
  const sqlContent = [
    '-- TD-009: Idempotent manual seed for 1,536-dim L2-normalised gemini-embedding-2 recipe vectors.',
    '-- Generated by scripts/recipes/generateEmbeddings.ts. Execute manually in Supabase SQL Editor.',
    'BEGIN;',
    '',
    ...statements,
    '',
    'COMMIT;',
    '',
    "SELECT COUNT(*) AS total, COUNT(embedding) AS embedded FROM public.recipes WHERE source = 'macrostack_catalog';",
    '',
  ].join('\n');

  fs.writeFileSync(sqlOutPath, sqlContent, 'utf8');
  return embeddedCount;
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  loadEnvFile(path.join(rootDir, '.env'));

  const opts = parseArgs(process.argv.slice(2));
  const batchesDir = path.join(rootDir, 'scripts', 'recipes', 'batches');
  const ingredientsPath = path.join(rootDir, 'scripts', 'recipes', 'ukIngredients.json');
  const cacheDir = path.join(rootDir, 'scripts', 'recipes', '.generated-embeddings');
  const sqlOutPath = path.join(rootDir, 'supabase', 'seeds', '06_recipe_embeddings.sql');

  const ingredientMap = JSON.parse(
    fs.readFileSync(ingredientsPath, 'utf8')
  ) as Record<string, IngredientEntry>;

  const allBatchesRecipes: BatchRecipe[] = [];
  for (const batchName of BATCH_FILES) {
    const filePath = path.join(batchesDir, `${batchName}.json`);
    const items = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BatchRecipe[];
    allBatchesRecipes.push(...items);
  }

  const selectedBatches = opts.batch
    ? BATCH_FILES.filter((b) => b === opts.batch)
    : [...BATCH_FILES];

  if (selectedBatches.length === 0) {
    throw new Error(
      `Invalid --batch "${opts.batch}". Expected one of: ${BATCH_FILES.join(', ')}`
    );
  }

  const scopedRecipes: BatchRecipe[] = [];
  for (const batchName of selectedBatches) {
    const filePath = path.join(batchesDir, `${batchName}.json`);
    const items = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BatchRecipe[];
    scopedRecipes.push(...items);
  }

  const filteredRecipes = opts.slug
    ? scopedRecipes.filter((r) => r.slug === opts.slug)
    : scopedRecipes;

  if (opts.slug && filteredRecipes.length === 0) {
    throw new Error(`Slug not found in selected batches: ${opts.slug}`);
  }

  if (opts.emitSqlOnly) {
    const count = emitSeedSql(allBatchesRecipes, cacheDir, sqlOutPath);
    console.log(`[emit-sql-only] Wrote ${count} embedding updates to ${sqlOutPath}`);
    return;
  }

  const missingRecipes = filteredRecipes.filter((recipe) => {
    if (opts.force) return true;
    return !fs.existsSync(path.join(cacheDir, `${recipe.slug}.json`));
  });

  const targets = missingRecipes.slice(0, opts.limit);

  if (opts.dryRun) {
    console.log(`[dry-run] model=${EMBEDDING_MODEL} (${EMBEDDING_DIMENSIONS}-dim L2-normalised)`);
    console.log(`[dry-run] total_in_scope=${filteredRecipes.length}`);
    console.log(`[dry-run] missing_count=${missingRecipes.length}`);
    console.log(`[dry-run] limit=${opts.limit}`);
    console.log(
      `[dry-run] targets=${targets.length > 0 ? targets.map((t) => t.slug).join(', ') : '(none)'}`
    );
    if (targets.length > 0) {
      console.log(`[dry-run] sample_text (${targets[0].slug}):\n${buildEmbeddingText(targets[0], ingredientMap)}`);
    }
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is required when not running with --dry-run or --emit-sql-only');
  }

  fs.mkdirSync(cacheDir, { recursive: true });

  for (const recipe of targets) {
    const text = buildEmbeddingText(recipe, ingredientMap);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:embedContent`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: `models/${EMBEDDING_MODEL}`,
        content: { parts: [{ text }] },
        taskType: 'RETRIEVAL_DOCUMENT',
        outputDimensionality: EMBEDDING_DIMENSIONS,
      }),
    });

    if (FAIL_FAST_STATUSES.has(response.status)) {
      const bodyText = await response.text();
      console.error(
        `Fail-fast HTTP ${response.status} for ${recipe.slug}: ${bodyText.slice(0, 300)}`
      );
      process.exit(1);
    }

    if (!response.ok) {
      const bodyText = await response.text();
      throw new Error(
        `HTTP ${response.status} embedding ${recipe.slug}: ${bodyText.slice(0, 300)}`
      );
    }

    const json = (await response.json()) as { embedding?: { values?: unknown } };
    const normalised = validateAndNormaliseVector(json?.embedding?.values);

    const cachePayload: CachedEmbedding = {
      slug: recipe.slug,
      model: EMBEDDING_MODEL,
      dimensions: EMBEDDING_DIMENSIONS,
      embedding: normalised,
      generatedAt: new Date().toISOString(),
    };

    fs.writeFileSync(
      path.join(cacheDir, `${recipe.slug}.json`),
      JSON.stringify(cachePayload),
      'utf8'
    );
    console.log(`Embedded ${recipe.slug} (${EMBEDDING_DIMENSIONS} dims, L2=1.0)`);
  }

  const count = emitSeedSql(allBatchesRecipes, cacheDir, sqlOutPath);
  console.log(`Updated ${sqlOutPath} with ${count}/${allBatchesRecipes.length} recipe embeddings.`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  process.exit(1);
});