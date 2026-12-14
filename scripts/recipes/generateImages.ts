import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

interface BatchIngredient {
  id: string;
  grams: number;
  quantityLabel: string;
}

interface BatchRecipe {
  slug: string;
  title: string;
  description: string;
  meal_types: string[];
  ingredients: BatchIngredient[];
}

interface IngredientEntry {
  name: string;
}

const BATCH_FILES = [
  '01_breakfast',
  '02_lunch',
  '03_dinner',
  '04_snack',
] as const;

const FAIL_FAST_STATUSES = new Set([401, 402, 403, 404, 429]);
const MAX_WEBP_BYTES = 2 * 1024 * 1024;
const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';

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
  limit: number;
  batch?: string;
  slug?: string;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    force: false,
    limit: 1,
  };

  for (const arg of argv) {
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--force') {
      opts.force = true;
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

const SURFACES = [
  'matte dark charcoal slate worktop',
  'light grey honed quartz worktop',
  'pale honed Cotswold limestone counter',
  'warm brushed oak kitchen table',
  'soft matte micro-concrete worktop',
] as const;

const ANGLES = [
  '45-degree editorial food-photography angle with shallow depth of field',
  'clean overhead flat-lay angle',
] as const;

function hashSlug(slug: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < slug.length; i += 1) {
    hash ^= slug.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function selectVessel(recipe: BatchRecipe): {
  vessel: string;
  isTallGlass: boolean;
} {
  const haystack = `${recipe.slug.replace(/[-_]/g, ' ')} ${recipe.title}`.toLowerCase();

  if (/\b(shakes?|smoothies?|lattes?|drinks?)\b/.test(haystack)) {
    return { vessel: 'tall clear glass', isTallGlass: true };
  }
  if (/\b(prep box(?:es)?|meal prep|bento|box(?:es)?)\b/.test(haystack)) {
    return { vessel: 'clean glass meal-prep container', isTallGlass: false };
  }
  if (
    /\b(porridge|oats|yoghurt|yogurt|bowls?|pots?|puddings?|curr(?:y|ies)|soups?|stews?|chillis?|chilis?|salads?|risottos?|noodles?|ramen|poke|pasta|gnocchi|bolognese|pies?|biryani|stir frys?|stir fries|dahl|dal)\b/.test(
      haystack
    )
  ) {
    return { vessel: 'matte ceramic stoneware bowl', isTallGlass: false };
  }
  return { vessel: 'understated matte ceramic plate', isTallGlass: false };
}

function resolveVisualStyle(recipe: BatchRecipe): {
  surface: string;
  vessel: string;
  angle: string;
} {
  const hash = hashSlug(recipe.slug);
  const surface = SURFACES[hash % SURFACES.length];
  const { vessel, isTallGlass } = selectVessel(recipe);
  const angle = isTallGlass ? ANGLES[0] : ANGLES[(hash >>> 3) % ANGLES.length];
  return { surface, vessel, angle };
}

function buildPrompt(
  recipe: BatchRecipe,
  ingredientMap: Record<string, IngredientEntry>
): string {
  const ingredientNames = recipe.ingredients
    .map((item) => ingredientMap[item.id]?.name ?? item.id.replace(/_/g, ' '))
    .join(', ');
  const mealContext = recipe.meal_types.join(', ');
  const { surface, vessel, angle } = resolveVisualStyle(recipe);

  return [
    `Natural-light UK editorial food photography of "${recipe.title}" (${mealContext}).`,
    recipe.description,
    `Key visible ingredients: ${ingredientNames}.`,
    `Served in a ${vessel} on a ${surface}, shot from a ${angle}.`,
    'Soft natural UK window daylight, realistic home-cooked plating, 4:3 horizontal composition.',
    'Strictly no coffee mugs, no linen napkins, no props or garnishes not listed in the ingredients, no text, no labels, no logos, no watermarks, no hands, no cutlery clutter.',
  ].join(' ');
}

function extractBase64Image(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidates = (payload as { candidates?: unknown[] }).candidates;
  if (!Array.isArray(candidates)) return null;

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const content = (candidate as { content?: { parts?: unknown[] } }).content;
    const parts = content?.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      const inlineData = (
        part as { inlineData?: { data?: string; mimeType?: string } }
      ).inlineData;
      if (inlineData?.data && typeof inlineData.data === 'string') {
        return inlineData.data;
      }
    }
  }
  return null;
}

async function encodeWebpUnderCap(inputBuffer: Buffer): Promise<Buffer> {
  const qualities = [82, 74, 65, 55];
  for (const quality of qualities) {
    const output = await sharp(inputBuffer)
      .resize(800, 600, { fit: 'cover', position: 'centre' })
      .webp({ quality })
      .toBuffer();
    if (output.byteLength <= MAX_WEBP_BYTES) {
      return output;
    }
  }
  throw new Error('Generated .webp exceeds 2 MB limit even at minimum quality');
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  loadEnvFile(path.join(rootDir, '.env'));

  const opts = parseArgs(process.argv.slice(2));
  const model = process.env.IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL;

  const batchesDir = path.join(rootDir, 'scripts', 'recipes', 'batches');
  const ingredientsPath = path.join(
    rootDir,
    'scripts',
    'recipes',
    'ukIngredients.json'
  );
  const outDir = path.join(rootDir, 'scripts', 'recipes', '.generated-images');

  const ingredientMap = JSON.parse(
    fs.readFileSync(ingredientsPath, 'utf8')
  ) as Record<string, IngredientEntry>;

  const selectedBatches = opts.batch
    ? BATCH_FILES.filter((b) => b === opts.batch)
    : [...BATCH_FILES];

  if (selectedBatches.length === 0) {
    throw new Error(
      `Invalid --batch "${opts.batch}". Expected one of: ${BATCH_FILES.join(', ')}`
    );
  }

  const allRecipes: BatchRecipe[] = [];
  for (const batchName of selectedBatches) {
    const filePath = path.join(batchesDir, `${batchName}.json`);
    const items = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BatchRecipe[];
    allRecipes.push(...items);
  }

  const filteredRecipes = opts.slug
    ? allRecipes.filter((r) => r.slug === opts.slug)
    : allRecipes;

  if (opts.slug && filteredRecipes.length === 0) {
    throw new Error(`Slug not found in selected batches: ${opts.slug}`);
  }

  const missingRecipes = filteredRecipes.filter((recipe) => {
    if (opts.force) return true;
    const targetPath = path.join(outDir, `${recipe.slug}.webp`);
    return !fs.existsSync(targetPath);
  });

  const targets = missingRecipes.slice(0, opts.limit);

  if (opts.dryRun) {
    console.log(`[dry-run] model=${model}`);
    console.log(`[dry-run] total_in_scope=${filteredRecipes.length}`);
    console.log(`[dry-run] missing_count=${missingRecipes.length}`);
    console.log(`[dry-run] limit=${opts.limit}`);
    console.log(
      `[dry-run] targets=${targets.length > 0 ? targets.map((t) => t.slug).join(', ') : '(none)'}`
    );
    for (const target of targets) {
      const style = resolveVisualStyle(target);
      console.log(
        `[dry-run] style ${target.slug}: surface="${style.surface}" | vessel="${style.vessel}" | angle="${style.angle}"`
      );
    }
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is required when not running with --dry-run');
  }

  if (targets.length === 0) {
    console.log('No target images to generate (all matched slugs already exist).');
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });

  for (const recipe of targets) {
    const prompt = buildPrompt(recipe, ingredientMap);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: {
            aspectRatio: '4:3',
            imageSize: '1K',
          },
        },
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
        `HTTP ${response.status} generating ${recipe.slug}: ${bodyText.slice(0, 300)}`
      );
    }

    const json = (await response.json()) as unknown;
    const base64Data = extractBase64Image(json);
    if (!base64Data) {
      throw new Error(`No inlineData image returned for ${recipe.slug}`);
    }

    const rawBuffer = Buffer.from(base64Data, 'base64');
    const webpBuffer = await encodeWebpUnderCap(rawBuffer);
    const outPath = path.join(outDir, `${recipe.slug}.webp`);
    fs.writeFileSync(outPath, webpBuffer);
    console.log(
      `Generated ${recipe.slug}.webp (${(webpBuffer.byteLength / 1024).toFixed(1)} KB)`
    );
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  process.exit(1);
});
