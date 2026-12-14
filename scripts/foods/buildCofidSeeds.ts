#!/usr/bin/env node
/**
 * Local zero-dependency seed generator for GOV.UK CoFID 2021 -> supabase/seeds/cofid_XX.sql
 * Usage:
 *   node --experimental-strip-types scripts/foods/buildCofidSeeds.ts --input=path/to/CoFID_2021.xlsx
 *   node --experimental-strip-types scripts/foods/buildCofidSeeds.ts --input=path/to/cofid-csv-dir
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

interface ProximateRow {
  foodCode: string;
  foodName: string;
  foodGroup: string;
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  saturatedFatG: number | null;
  sugarG: number | null;
  fibreG: number | null;
}

interface CofidRecord extends ProximateRow {
  sodiumMg: number | null;
  isLiquid: boolean;
}

const MAX_CHUNK_BYTES = 750 * 1024;
const OUT_DIR = path.resolve(process.cwd(), "supabase", "seeds");

function parseArgs(): string {
  const arg = process.argv.find((a) => a.startsWith("--input="));
  if (!arg) throw new Error("Missing --input=<path-to-cofid-xlsx-or-dir>");
  return path.resolve(process.cwd(), arg.slice("--input=".length));
}

function normaliseNumber(raw: string | undefined, required: true): number;
function normaliseNumber(raw: string | undefined, required: false): number | null;
function normaliseNumber(raw: string | undefined, required: boolean): number | null {
  const val = (raw ?? "").trim();
  if (!val || val === "N" || val === "n" || val === "-" || val === "*") return required ? 0 : null;
  if (val.toLowerCase() === "tr") return 0;
  const num = Number(val.replace(/[()[\]]/g, ""));
  if (!Number.isFinite(num)) return required ? 0 : null;
  return Math.round(num * 100) / 100;
}

function isLiquidGroup(group: string, name: string): boolean {
  const g = group.toLowerCase();
  if (g.includes("beverage") || g.includes("alcoholic") || (g.includes("milk") && !g.includes("cheese"))) {
    return true;
  }
  return /\b(juice|squash|cola|lemonade|beer|lager|cider|wine|smoothie|milkshake|coffee, infusion|tea, infusion)\b/i.test(name);
}

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset === -1) throw new Error("Invalid XLSX/ZIP file (EOCD not found)");
  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);
  for (let idx = 0; idx < cdCount; idx++) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const lhOffset = buf.readUInt32LE(cdOffset + 42);
    const fileName = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString("utf8");
    const dataStart = lhOffset + 30 + buf.readUInt16LE(lhOffset + 26) + buf.readUInt16LE(lhOffset + 28);
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) entries.set(fileName, compressed);
    else if (method === 8) entries.set(fileName, zlib.inflateRawSync(compressed));
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function getXmlAttr(attrs: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = attrs.match(new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`));
  return match ? decodeXmlEntities(match[1]) : null;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
  return col - 1;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRegex.exec(xml)) !== null) {
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let parts = "";
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(m[1])) !== null) parts += decodeXmlEntities(tm[1]);
    strings.push(parts);
  }
  return strings;
}

function parseSheetRows(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRegex.exec(xml)) !== null) {
    const row: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRegex.exec(rm[1])) !== null) {
      if (cm[2] === undefined) continue;
      const attrs = cm[1];
      const body = cm[2];
      const ref = getXmlAttr(attrs, "r");
      const cellType = getXmlAttr(attrs, "t") ?? "";
      const colIdx = ref ? colRefToIndex(ref) : row.length;
      if (colIdx < 0) continue;
      let val = "";
      if (cellType === "inlineStr") {
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRegex.exec(body)) !== null) val += decodeXmlEntities(tm[1]);
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        val = cellType === "s" ? (sharedStrings[Number(rawV)] ?? "") : rawV;
      }
      row[colIdx] = val;
    }
    rows.push(row);
  }
  return rows;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseCsvRows(text: string): string[][] {
  return text.split(/\r?\n/).filter((l) => l.trim().length > 0).map(parseCsvLine);
}

function findHeaderIndex(rows: string[][]): number {
  return rows.findIndex((r) => r.some((c) => c && c.trim().toLowerCase() === "food code"));
}

function findInorgHeaderIndex(rows: string[][]): number {
  return rows.findIndex((r) => {
    const cells = r.map((c) => (c ?? "").trim().toLowerCase());
    return (
      cells.some((c) => c === "food code") ||
      (cells.some((c) => c === "food name") && cells.some((c) => c.includes("sodium")))
    );
  });
}

function buildColMap(rows: string[][], headerIdx: number): { colMap: Map<string, number>; dataStartIdx: number } {
  const headerRow = rows[headerIdx] ?? [];
  const nextRow = rows[headerIdx + 1];
  const hasUnitsRow =
    Array.isArray(nextRow) && !nextRow.some((c) => c && c.trim().toLowerCase() === "food code");
  const unitsRow = hasUnitsRow ? nextRow : [];
  const maxLen = Math.max(headerRow.length, unitsRow.length);
  const colMap = new Map<string, number>();

  for (let idx = 0; idx < maxLen; idx++) {
    const h = (headerRow[idx] ?? "").trim();
    const u = (unitsRow[idx] ?? "").trim();
    const combined = `${h} ${u}`.trim().toLowerCase().replace(/\s+/g, " ");
    const hOnly = h.toLowerCase().replace(/\s+/g, " ");
    if (combined && !colMap.has(combined)) colMap.set(combined, idx);
    if (hOnly && !colMap.has(hOnly)) colMap.set(hOnly, idx);
  }
  return { colMap, dataStartIdx: headerIdx + (hasUnitsRow ? 2 : 1) };
}

function findCol(colMap: Map<string, number>, ...candidates: string[]): number {
  for (const cand of candidates) {
    const exact = colMap.get(cand.toLowerCase());
    if (exact !== undefined) return exact;
  }
  for (const cand of candidates) {
    const lc = cand.toLowerCase();
    for (const [k, idx] of colMap.entries()) {
      if (k.includes(lc)) return idx;
    }
  }
  return -1;
}

function requireCol(colMap: Map<string, number>, label: string, ...candidates: string[]): number {
  const idx = findCol(colMap, ...candidates);
  if (idx === -1) throw new Error(`Required column '${label}' not found (tried: ${candidates.join(", ")})`);
  return idx;
}

function normaliseRelTarget(rawTarget: string): string {
  const cleaned = rawTarget.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");
  if (cleaned.startsWith("xl/")) return cleaned;
  return `xl/${cleaned.replace(/^(\.\.\/)+/, "")}`;
}

function loadSheetsFromInput(inputPath: string): { proxRows: string[][]; inorgRows: string[][] } {
  if (fs.statSync(inputPath).isDirectory()) {
    const files = fs.readdirSync(inputPath);
    const proxFile = files.find((f) => /1\.3|proximate/i.test(f) && f.endsWith(".csv"));
    const inorgFile = files.find((f) => /1\.4|inorganic/i.test(f) && f.endsWith(".csv"));
    if (!proxFile) throw new Error(`No 1.3 Proximates CSV found in ${inputPath}`);
    if (!inorgFile) throw new Error(`No 1.4 Inorganics CSV found in ${inputPath}`);
    return {
      proxRows: parseCsvRows(fs.readFileSync(path.join(inputPath, proxFile), "utf8")),
      inorgRows: parseCsvRows(fs.readFileSync(path.join(inputPath, inorgFile), "utf8")),
    };
  }
  const entries = readZipEntries(fs.readFileSync(inputPath));
  const wbXml = entries.get("xl/workbook.xml")?.toString("utf8") ?? "";
  const relsXml = entries.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  const ssXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const sharedStrings = ssXml ? parseSharedStrings(ssXml) : [];
  const relMap = new Map<string, string>();
  for (const rm of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = getXmlAttr(rm[1], "Id");
    const target = getXmlAttr(rm[1], "Target");
    if (id && target) relMap.set(id, normaliseRelTarget(target));
  }
  const sheetMap = new Map<string, string>();
  for (const sm of wbXml.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = getXmlAttr(sm[1], "name");
    const rId = getXmlAttr(sm[1], "r:id");
    if (name && rId) {
      const target = relMap.get(rId);
      if (target) sheetMap.set(name, target);
    }
  }
  const proxKey = [...sheetMap.keys()].find((n) => /1\.3|proximate/i.test(n));
  const inorgKey = [...sheetMap.keys()].find((n) => /1\.4|inorganic/i.test(n));
  if (!proxKey) throw new Error("Could not find '1.3 Proximates' sheet in XLSX");
  if (!inorgKey) throw new Error("Could not find '1.4 Inorganics' sheet in XLSX");
  const proxXml = entries.get(sheetMap.get(proxKey)!)?.toString("utf8") ?? "";
  const inorgXml = entries.get(sheetMap.get(inorgKey)!)?.toString("utf8") ?? "";
  if (!proxXml) throw new Error(`Missing XML entry for sheet '${proxKey}'`);
  if (!inorgXml) throw new Error(`Missing XML entry for sheet '${inorgKey}'`);
  return {
    proxRows: parseSheetRows(proxXml, sharedStrings),
    inorgRows: parseSheetRows(inorgXml, sharedStrings),
  };
}

function sqlLiteral(val: string | number | boolean | null): string {
  if (val === null) return "NULL";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "0";
  return `'${val.replace(/'/g, "''")}'`;
}

function buildInsertStatement(batch: CofidRecord[]): string {
  const values = batch
    .map(
      (r) =>
        `(${sqlLiteral(r.foodCode)}, ${sqlLiteral(r.foodName)}, ${sqlLiteral(r.foodGroup)}, ${sqlLiteral(r.caloriesKcal)}, ${sqlLiteral(r.proteinG)}, ${sqlLiteral(r.carbsG)}, ${sqlLiteral(r.fatG)}, ${sqlLiteral(r.saturatedFatG)}, ${sqlLiteral(r.sugarG)}, ${sqlLiteral(r.fibreG)}, ${sqlLiteral(r.sodiumMg)}, ${sqlLiteral(r.isLiquid)})`
    )
    .join(",\n");

  return `INSERT INTO public.uk_cofid_foods (food_code, food_name, food_group, calories_kcal, protein_g, carbs_g, fat_g, saturated_fat_g, sugar_g, fibre_g, sodium_mg, is_liquid)\nVALUES\n${values}\nON CONFLICT (food_code) DO UPDATE SET\n  food_name = EXCLUDED.food_name,\n  food_group = EXCLUDED.food_group,\n  calories_kcal = EXCLUDED.calories_kcal,\n  protein_g = EXCLUDED.protein_g,\n  carbs_g = EXCLUDED.carbs_g,\n  fat_g = EXCLUDED.fat_g,\n  saturated_fat_g = EXCLUDED.saturated_fat_g,\n  sugar_g = EXCLUDED.sugar_g,\n  fibre_g = EXCLUDED.fibre_g,\n  sodium_mg = EXCLUDED.sodium_mg,\n  is_liquid = EXCLUDED.is_liquid;\n`;
}

function validateRecords(records: CofidRecord[]): void {
  if (records.length === 0) throw new Error("Validation failed: 0 food records parsed");
  const seenCodes = new Set<string>();
  const checkRange = (rec: CofidRecord, field: string, val: number | null, min: number, max: number) => {
    if (val !== null && (val < min || val > max)) {
      throw new Error(
        `Validation failed: ${field}=${val} out of range [${min}, ${max}] for ${rec.foodCode} (${rec.foodName})`
      );
    }
  };
  let sugarCount = 0;
  let sodiumCount = 0;
  for (const rec of records) {
    if (seenCodes.has(rec.foodCode)) {
      throw new Error(`Validation failed: duplicate food_code '${rec.foodCode}' (${rec.foodName})`);
    }
    seenCodes.add(rec.foodCode);
    checkRange(rec, "calories_kcal", rec.caloriesKcal, 0, 950);
    checkRange(rec, "protein_g", rec.proteinG, 0, 100);
    checkRange(rec, "carbs_g", rec.carbsG, 0, 106);
    checkRange(rec, "fat_g", rec.fatG, 0, 100);
    checkRange(rec, "saturated_fat_g", rec.saturatedFatG, 0, 100);
    checkRange(rec, "sugar_g", rec.sugarG, 0, 106);
    checkRange(rec, "fibre_g", rec.fibreG, 0, 100);
    checkRange(rec, "sodium_mg", rec.sodiumMg, 0, 45000);
    if (rec.sugarG !== null) sugarCount++;
    if (rec.sodiumMg !== null) sodiumCount++;
  }
  const sugarPct = (sugarCount / records.length) * 100;
  const sodiumPct = (sodiumCount / records.length) * 100;
  if (sugarPct < 50) {
    throw new Error(`Validation failed: sugar_g non-null coverage is ${sugarPct.toFixed(1)}% (< 50%)`);
  }
  if (sodiumPct < 50) {
    throw new Error(`Validation failed: sodium_mg non-null coverage is ${sodiumPct.toFixed(1)}% (< 50%)`);
  }
}

interface DisambiguatedCode {
  original: string;
  assigned: string;
  foodName: string;
}

function printQaSummary(records: CofidRecord[], disambiguated: DisambiguatedCode[]): void {
  const total = records.length;
  const pct = (count: number) => `${count}/${total} (${((count / total) * 100).toFixed(1)}%)`;
  const sugarCount = records.filter((r) => r.sugarG !== null).length;
  const fibreCount = records.filter((r) => r.fibreG !== null).length;
  const satCount = records.filter((r) => r.saturatedFatG !== null).length;
  const sodiumCount = records.filter((r) => r.sodiumMg !== null).length;

  console.log("=== CoFID 2021 Parse QA Summary ===");
  console.log(`Total rows: ${total}`);
  console.log(`sugar_g non-null: ${pct(sugarCount)}`);
  console.log(`fibre_g non-null: ${pct(fibreCount)}`);
  console.log(`saturated_fat_g non-null: ${pct(satCount)}`);
  console.log(`sodium_mg non-null: ${pct(sodiumCount)}`);
  if (disambiguated.length > 0) {
    console.log(
      `Disambiguated duplicate food_codes (${disambiguated.length}): ` +
        disambiguated.map((d) => `${d.original} -> ${d.assigned} (${d.foodName})`).join("; ")
    );
  }

  const findSample = (name: string) => records.find((r) => r.foodName.toLowerCase() === name.toLowerCase());
  const samples = [
    findSample("Ackee, canned, drained"),
    findSample("Almonds, flaked and ground"),
    findSample("Chicken, breast, casseroled") ?? findSample("Chicken, breast, raw"),
  ];
  for (const s of samples) {
    if (s) {
      console.log(
        `Sample [${s.foodCode}] ${s.foodName}: kcal=${s.caloriesKcal}, P=${s.proteinG}, C=${s.carbsG}, F=${s.fatG}, sat=${s.saturatedFatG}, sugar=${s.sugarG}, fibre=${s.fibreG}, Na=${s.sodiumMg}`
      );
    }
  }
}

function main() {
  const inputPath = parseArgs();
  const { proxRows, inorgRows } = loadSheetsFromInput(inputPath);
  const proxHeaderIdx = findHeaderIndex(proxRows);
  if (proxHeaderIdx === -1) throw new Error("Header row with 'Food Code' not found in Proximates");
  const { colMap: pCols, dataStartIdx: proxStartIdx } = buildColMap(proxRows, proxHeaderIdx);

  const idxCode = requireCol(pCols, "foodCode", "food code");
  const idxName = requireCol(pCols, "foodName", "food name");
  const idxGroup = findCol(pCols, "group");
  const idxKcal = requireCol(pCols, "calories", "energy (kcal)");
  const idxProt = requireCol(pCols, "protein", "protein (g)", "protein");
  const idxCarb = requireCol(pCols, "carbs", "carbohydrate (g)", "carbohydrate");
  const idxFat = requireCol(pCols, "fat", "fat (g)", "fat");
  const idxSat = requireCol(pCols, "saturatedFat", "satd fa /100g fd (g)", "satd fa /100g fd");
  const idxSugar = requireCol(pCols, "sugar", "total sugars (g)", "total sugars");
  const idxFibre = requireCol(pCols, "fibre", "aoac fibre (g)", "aoac fibre", "englyst fibre (g)", "englyst fibre");

  const inorgHeaderIdx = findInorgHeaderIndex(inorgRows);
  if (inorgHeaderIdx === -1) throw new Error("Header row with 'Food Code' or 'Food Name' + 'Sodium' not found in 1.4 Inorganics");
  const { colMap: iCols, dataStartIdx: inorgStartIdx } = buildColMap(inorgRows, inorgHeaderIdx);
  const iCodeRaw = findCol(iCols, "food code");
  const iName = findCol(iCols, "food name");
  const iCode = iCodeRaw !== -1 ? iCodeRaw : iName === 1 ? 0 : requireCol(iCols, "inorganics foodCode", "food code");
  const iSodium = requireCol(iCols, "sodium", "sodium (mg)", "sodium");

  const sodiumByCodeAndName = new Map<string, number | null>();
  const sodiumByCodeFallback = new Map<string, number | null>();
  const sodiumByCodeCount = new Map<string, number>();
  for (let r = inorgStartIdx; r < inorgRows.length; r++) {
    const code = (inorgRows[r][iCode] ?? "").trim();
    if (!code || !/^\d+-\d+/.test(code)) continue;
    const sodium = normaliseNumber(inorgRows[r][iSodium], false);
    const name = iName !== -1 ? (inorgRows[r][iName] ?? "").trim().toLowerCase() : "";
    if (name) sodiumByCodeAndName.set(`${code}::${name}`, sodium);
    sodiumByCodeCount.set(code, (sodiumByCodeCount.get(code) ?? 0) + 1);
    sodiumByCodeFallback.set(code, sodium);
  }

  const records: CofidRecord[] = [];
  const codeOccurrence = new Map<string, number>();
  const usedCodes = new Set<string>();
  const disambiguatedCodes: DisambiguatedCode[] = [];
  for (let r = proxStartIdx; r < proxRows.length; r++) {
    const row = proxRows[r];
    const rawFoodCode = (row[idxCode] ?? "").trim();
    const foodName = (row[idxName] ?? "").trim();
    if (!rawFoodCode || !foodName) continue;
    const occ = (codeOccurrence.get(rawFoodCode) ?? 0) + 1;
    codeOccurrence.set(rawFoodCode, occ);
    let foodCode = occ === 1 ? rawFoodCode : `${rawFoodCode}-${occ}`;
    let suffix = occ;
    while (usedCodes.has(foodCode)) {
      suffix++;
      foodCode = `${rawFoodCode}-${suffix}`;
    }
    usedCodes.add(foodCode);
    if (foodCode !== rawFoodCode) {
      disambiguatedCodes.push({ original: rawFoodCode, assigned: foodCode, foodName });
    }
    const foodGroup = idxGroup !== -1 ? (row[idxGroup] ?? "").trim() : "";
    const exactNa = sodiumByCodeAndName.get(`${rawFoodCode}::${foodName.toLowerCase()}`);
    const sodiumMg =
      exactNa !== undefined
        ? exactNa
        : sodiumByCodeCount.get(rawFoodCode) === 1
          ? (sodiumByCodeFallback.get(rawFoodCode) ?? null)
          : null;
    records.push({
      foodCode,
      foodName,
      foodGroup,
      caloriesKcal: normaliseNumber(row[idxKcal], true),
      proteinG: normaliseNumber(row[idxProt], true),
      carbsG: normaliseNumber(row[idxCarb], true),
      fatG: normaliseNumber(row[idxFat], true),
      saturatedFatG: normaliseNumber(row[idxSat], false),
      sugarG: normaliseNumber(row[idxSugar], false),
      fibreG: normaliseNumber(row[idxFibre], false),
      sodiumMg,
      isLiquid: isLiquidGroup(foodGroup, foodName),
    });
  }

  validateRecords(records);
  printQaSummary(records, disambiguatedCodes);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  let chunkIndex = 1;
  let currentBatch: CofidRecord[] = [];
  let currentSize = 64;

  const flushChunk = () => {
    if (currentBatch.length === 0) return;
    const sql =
      `-- UK CoFID 2021 Seed Chunk ${chunkIndex} (OGL v3.0)\nBEGIN;\n` +
      buildInsertStatement(currentBatch) +
      `COMMIT;\nSELECT count(*) AS uk_cofid_total_rows FROM public.uk_cofid_foods;\n`;
    fs.writeFileSync(path.join(OUT_DIR, `cofid_${String(chunkIndex).padStart(2, "0")}.sql`), sql, "utf8");
    chunkIndex++;
    currentBatch = [];
    currentSize = 64;
  };

  for (const rec of records) {
    const estBytes = 220 + Buffer.byteLength(rec.foodName + rec.foodGroup, "utf8");
    if (currentSize + estBytes > MAX_CHUNK_BYTES && currentBatch.length > 0) flushChunk();
    currentBatch.push(rec);
    currentSize += estBytes;
  }
  flushChunk();
  console.log(`Generated ${chunkIndex - 1} seed file(s) for ${records.length} UK CoFID foods in ${OUT_DIR}`);
}

main();
