import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const BUCKET_NAME = 'exercise-visuals';
const MAX_WEBP_BYTES = 512000;
const DEFAULT_SUPABASE_URL = 'https://mdhacslestacihqwohop.supabase.co';
const ALLOWED_EXTS = new Set(['.webp', '.png', '.jpg', '.jpeg']);
const EXT_PRIORITY = ['.webp', '.png', '.jpg', '.jpeg'] as const;

function loadEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

interface CliOptions {
  dryRun: boolean;
  emitSqlOnly: boolean;
  slug?: string;
  sourceDir?: string;
  mapPath?: string;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { dryRun: false, emitSqlOnly: false };
  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--emit-sql-only') opts.emitSqlOnly = true;
    else if (arg.startsWith('--slug=')) opts.slug = arg.slice('--slug='.length).trim();
    else if (arg.startsWith('--source-dir=')) opts.sourceDir = arg.slice('--source-dir='.length).trim();
    else if (arg.startsWith('--map=')) opts.mapPath = arg.slice('--map='.length).trim();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function parseCanonicalSlugs(seedPath: string): string[] {
  const raw = fs.readFileSync(seedPath, 'utf8');
  const slugs: string[] = [];
  const regex = /^\s*\(true,\s*NULL,\s*'([a-z0-9-]+)'/gm;
  for (const match of raw.matchAll(regex)) {
    slugs.push(match[1]);
  }
  return Array.from(new Set(slugs)).sort();
}

const IGNORED_DIRS = new Set(['premium-samples', 'equipment', 'muscles', '.github', 'node_modules']);

function findFlatDirs(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const nameLower = entry.name.toLowerCase();
    if (IGNORED_DIRS.has(nameLower)) continue;
    const fullPath = path.join(dir, entry.name);
    if (nameLower === 'flat' && path.basename(dir).toLowerCase() === 'images') {
      out.push(fullPath);
      continue;
    }
    findFlatDirs(fullPath, out);
  }
}

function walkSourceFiles(dir: string, out: Map<string, string>): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name.toLowerCase())) continue;
      walkSourceFiles(path.join(dir, entry.name), out);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) continue;
    const fileNameLower = entry.name.toLowerCase();
    if (!out.has(fileNameLower)) {
      out.set(fileNameLower, path.join(dir, entry.name));
    }
  }
}

function resolveCandidateFile(
  slug: string,
  mappedName: string | undefined,
  fileIndex: Map<string, string>
): string | null {
  if (mappedName) {
    const exact = fileIndex.get(path.basename(mappedName).toLowerCase());
    if (exact) return exact;
    const base = path.basename(mappedName, path.extname(mappedName)).toLowerCase();
    for (const ext of EXT_PRIORITY) {
      const hit = fileIndex.get(`${base}${ext}`);
      if (hit) return hit;
    }
  }
  for (const suffix of ['-peak', '-main', '', '-start']) {
    for (const ext of EXT_PRIORITY) {
      const hit = fileIndex.get(`${slug}${suffix}${ext}`);
      if (hit) return hit;
    }
  }
  return null;
}

async function normaliseToWebp(filePath: string): Promise<Buffer> {
  const input = fs.readFileSync(filePath);
  for (const quality of [82, 74, 65, 55]) {
    const out = await sharp(input)
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality })
      .toBuffer();
    if (out.byteLength <= MAX_WEBP_BYTES) return out;
  }
  throw new Error(`Normalised .webp for ${path.basename(filePath)} exceeds 500 KB limit`);
}

function buildActivationSql(verifiedSlugs: string[], publicBaseUrl: string): string {
  const sorted = [...verifiedSlugs].sort();
  const slugList = sorted.map((s) => `'${s.replace(/'/g, "''")}'`).join(',\n  ');
  return [
    '-- Phase 2: Manual activation of verified exercise-visuals/*.webp assets',
    '-- Review carefully and execute in the Supabase SQL Editor.',
    'BEGIN;',
    '',
    'UPDATE public.exercises',
    'SET',
    `  image_url = '${publicBaseUrl}/' || slug || '.webp',`,
    '  updated_at = now()',
    'WHERE is_system = true',
    '  AND slug IN (',
    `  ${slugList}`,
    '  );',
    '',
    'COMMIT;',
    '',
    '-- Verification query:',
    'SELECT slug, image_url',
    'FROM public.exercises',
    'WHERE is_system = true',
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

  const seedPath = path.join(rootDir, 'supabase', 'seeds', '07_uk_exercises.sql');
  const allSlugs = parseCanonicalSlugs(seedPath);
  if (opts.slug && !allSlugs.includes(opts.slug)) {
    throw new Error(`Slug not found in 07_uk_exercises.sql: ${opts.slug}`);
  }
  const targetSlugs = opts.slug ? [opts.slug] : allSlugs;

  const sourceRoot = opts.sourceDir
    ? path.resolve(rootDir, opts.sourceDir)
    : path.join(rootDir, 'scripts', 'exercises', '.source-visuals');
  const mapFile = opts.mapPath
    ? path.resolve(rootDir, opts.mapPath)
    : path.join(rootDir, 'scripts', 'exercises', 'slug-map.json');
  const slugMap: Record<string, string> = fs.existsSync(mapFile)
    ? (JSON.parse(fs.readFileSync(mapFile, 'utf8')) as Record<string, string>)
    : {};

  const fileIndex = new Map<string, string>();
  const flatDirs: string[] = [];
  findFlatDirs(sourceRoot, flatDirs);
  if (flatDirs.length > 0) {
    for (const flatDir of flatDirs) walkSourceFiles(flatDir, fileIndex);
  } else {
    walkSourceFiles(sourceRoot, fileIndex);
  }

  const matched = new Map<string, string>();
  for (const slug of targetSlugs) {
    const found = resolveCandidateFile(slug, slugMap[slug], fileIndex);
    if (found) matched.set(slug, found);
  }

  const matchedSlugs = [...matched.keys()].sort();
  if (opts.dryRun) {
    console.log(`[dry-run] canonical_slugs=${allSlugs.length}`);
    console.log(`[dry-run] matched_files=${matchedSlugs.length}`);
    console.log(`[dry-run] missing=${targetSlugs.length - matchedSlugs.length}`);
    return;
  }

  if (matchedSlugs.length === 0) {
    console.log('No matched exercise visuals found.');
    return;
  }

  const supabaseUrl = (process.env.SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL).replace(/\/$/, '');
  const publicBaseUrl = `${supabaseUrl}/storage/v1/object/public/${BUCKET_NAME}`;
  const verifiedSlugs: string[] = [];

  if (opts.emitSqlOnly) {
    verifiedSlugs.push(...matchedSlugs);
  } else {
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!serviceRoleKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required unless --dry-run or --emit-sql-only');
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    for (const slug of matchedSlugs) {
      const sourcePath = matched.get(slug)!;
      const webpBuffer = await normaliseToWebp(sourcePath);
      const objectPath = `${slug}.webp`;
      const { error: uploadError } = await supabase.storage
        .from(BUCKET_NAME)
        .upload(objectPath, webpBuffer, { upsert: true, contentType: 'image/webp' });
      if (uploadError) throw new Error(`Upload failed for ${objectPath}: ${uploadError.message}`);

      const publicUrl = `${publicBaseUrl}/${objectPath}`;
      const resp = await fetch(publicUrl, { method: 'GET' });
      if (resp.status !== 200) throw new Error(`Public verification failed for ${publicUrl}: HTTP ${resp.status}`);
      verifiedSlugs.push(slug);
      console.log(`Uploaded & verified ${objectPath} (${(webpBuffer.byteLength / 1024).toFixed(1)} KB)`);
    }
  }

  const sqlOutPath = path.join(rootDir, 'supabase', 'seeds', '08_activate_exercise_visuals.sql');
  fs.mkdirSync(path.dirname(sqlOutPath), { recursive: true });
  fs.writeFileSync(sqlOutPath, buildActivationSql(verifiedSlugs, publicBaseUrl), 'utf8');
  console.log(`Wrote manual activation SQL for ${verifiedSlugs.length} slugs to ${sqlOutPath}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
