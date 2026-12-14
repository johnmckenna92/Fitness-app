import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

interface BatchRecipe {
  slug: string;
}

const BATCH_FILES = [
  '01_breakfast',
  '02_lunch',
  '03_dinner',
  '04_snack',
] as const;

const ALLOWED_EXTENSIONS = new Set(['.webp', '.png', '.jpg', '.jpeg']);
const MAX_WEBP_BYTES = 2 * 1024 * 1024;
const BUCKET_NAME = 'recipe-images';
const DEFAULT_SUPABASE_URL = 'https://mdhacslestacihqwohop.supabase.co';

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
  batch?: string;
  slug?: string;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { dryRun: false };

  for (const arg of argv) {
    if (arg === '--dry-run') {
      opts.dryRun = true;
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

async function normaliseToWebp(filePath: string): Promise<Buffer> {
  const inputBuffer = fs.readFileSync(filePath);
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
  throw new Error(
    `Normalised .webp for ${path.basename(filePath)} exceeds 2 MB limit`
  );
}

function buildActivationSql(verifiedSlugs: string[], publicBaseUrl: string): string {
  const sorted = [...verifiedSlugs].sort();
  const slugList = sorted.map((s) => `'${s.replace(/'/g, "''")}'`).join(',\n  ');

  return [
    '-- TD-008 Part B: Manual activation of verified recipe-images/*.webp assets',
    '-- Review carefully and execute in the Supabase SQL Editor.',
    'BEGIN;',
    '',
    'UPDATE public.recipes',
    'SET',
    `  image_url = '${publicBaseUrl}/' || slug || '.webp',`,
    '  has_valid_image = true',
    "WHERE source = 'macrostack_catalog'",
    '  AND slug IN (',
    `  ${slugList}`,
    '  );',
    '',
    'COMMIT;',
    '',
    '-- Verification query:',
    'SELECT slug, image_url, has_valid_image',
    'FROM public.recipes',
    "WHERE source = 'macrostack_catalog'",
    '  AND slug IN (',
    `  ${slugList}`,
    '  )',
    'ORDER BY slug;',
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  loadEnvFile(path.join(rootDir, '.env'));

  const opts = parseArgs(process.argv.slice(2));
  const batchesDir = path.join(rootDir, 'scripts', 'recipes', 'batches');
  const imagesDir = path.join(rootDir, 'scripts', 'recipes', '.generated-images');

  const allValidSlugs = new Set<string>();
  const scopedSlugs = new Set<string>();

  if (opts.batch && !BATCH_FILES.includes(opts.batch as (typeof BATCH_FILES)[number])) {
    throw new Error(
      `Invalid --batch "${opts.batch}". Expected one of: ${BATCH_FILES.join(', ')}`
    );
  }

  for (const batchName of BATCH_FILES) {
    const filePath = path.join(batchesDir, `${batchName}.json`);
    const items = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BatchRecipe[];
    for (const item of items) {
      allValidSlugs.add(item.slug);
      if (!opts.batch || opts.batch === batchName) {
        if (!opts.slug || opts.slug === item.slug) {
          scopedSlugs.add(item.slug);
        }
      }
    }
  }

  if (opts.slug && !allValidSlugs.has(opts.slug)) {
    throw new Error(`Slug not found in 120-recipe whitelist: ${opts.slug}`);
  }

  const matchedBySlug = new Map<string, string>();
  const ignoredFiles: string[] = [];

  if (fs.existsSync(imagesDir)) {
    const entries = fs.readdirSync(imagesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        ignoredFiles.push(entry.name);
        continue;
      }
      const baseSlug = path.basename(entry.name, ext);
      if (!allValidSlugs.has(baseSlug)) {
        ignoredFiles.push(entry.name);
        continue;
      }
      if (!scopedSlugs.has(baseSlug)) continue;

      const existing = matchedBySlug.get(baseSlug);
      if (!existing || ext === '.webp') {
        matchedBySlug.set(baseSlug, path.join(imagesDir, entry.name));
      }
    }
  }

  const matchedSlugs = [...matchedBySlug.keys()].sort();

  if (opts.dryRun) {
    console.log(`[dry-run] whitelist_count=${allValidSlugs.size}`);
    console.log(`[dry-run] matched_files=${matchedSlugs.length}`);
    console.log(`[dry-run] ignored_files=${ignoredFiles.length}`);
    console.log(
      `[dry-run] matched_slugs=${matchedSlugs.length > 0 ? matchedSlugs.join(', ') : '(none)'}`
    );
    return;
  }

  if (matchedSlugs.length === 0) {
    console.log('No matched recipe images found to upload.');
    return;
  }

  const supabaseUrl = (
    process.env.SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL
  ).replace(/\/$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is required when not running with --dry-run'
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const publicBaseUrl = `${supabaseUrl}/storage/v1/object/public/${BUCKET_NAME}`;
  const verifiedSlugs: string[] = [];

  for (const slug of matchedSlugs) {
    const sourcePath = matchedBySlug.get(slug);
    if (!sourcePath) continue;

    const webpBuffer = await normaliseToWebp(sourcePath);
    const objectPath = `${slug}.webp`;

    const { error: uploadError } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(objectPath, webpBuffer, {
        upsert: true,
        contentType: 'image/webp',
      });

    if (uploadError) {
      throw new Error(`Upload failed for ${objectPath}: ${uploadError.message}`);
    }

    const publicUrl = `${publicBaseUrl}/${objectPath}`;
    const verifyResp = await fetch(publicUrl, { method: 'GET' });
    if (verifyResp.status !== 200) {
      throw new Error(
        `Public verification failed for ${publicUrl}: HTTP ${verifyResp.status}`
      );
    }

    verifiedSlugs.push(slug);
    console.log(
      `Uploaded & verified ${objectPath} (${(webpBuffer.byteLength / 1024).toFixed(1)} KB)`
    );
  }

  if (verifiedSlugs.length > 0) {
    const sqlOutPath = path.join(
      rootDir,
      'supabase',
      'seeds',
      '05_activate_images.sql'
    );
    fs.mkdirSync(path.dirname(sqlOutPath), { recursive: true });
    fs.writeFileSync(
      sqlOutPath,
      buildActivationSql(verifiedSlugs, publicBaseUrl),
      'utf8'
    );
    console.log(
      `Wrote manual activation SQL for ${verifiedSlugs.length} verified slugs to ${sqlOutPath}`
    );
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  process.exit(1);
});
