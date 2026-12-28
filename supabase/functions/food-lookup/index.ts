import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const OFF_USER_AGENT = "MacroStack/1.0 (contact@macrostack.co.uk)";
const OFF_PRODUCT_FIELDS =
  "code,product_name,product_name_en,generic_name,brands,categories_tags,quantity,serving_size,serving_quantity,serving_quantity_unit,nutrition_data_per,nutriments,image_front_url,image_url";
const OFF_SEARCH_FIELDS =
  "code,product_name,product_name_en,generic_name,brands,categories_tags,quantity,serving_size,serving_quantity,serving_quantity_unit,nutrition_data_per,nutriments,image_front_url,image_url";

function enforceHttps(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return trimmed;
}

function round1(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 10) / 10;
}

function num(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function extractKcal100g(n: Record<string, unknown>): number {
  const kcal = num(n["energy-kcal_100g"]);
  if (kcal > 0) return kcal;
  const kj = num(n["energy-kj_100g"] ?? n["energy_100g"]);
  return kj > 0 ? Math.round(kj / 4.184) : 0;
}

function extractSodiumMg100g(n: Record<string, unknown>): number {
  const sodiumG = num(n["sodium_100g"]);
  if (sodiumG > 0) return Math.round(sodiumG * 1000);
  const saltG = num(n["salt_100g"]);
  return saltG > 0 ? Math.round(saltG * 400) : 0;
}

function parsePackSize(raw: string | null | undefined): { amount: number; unit: "ml" | "g" } | null {
  if (!raw || typeof raw !== "string") return null;
  const match = raw.match(/(\d+(?:\.\d+)?)\s*(ml|l|g|kg)\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unitRaw = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (unitRaw === "l") return { amount: Math.round(amount * 1000 * 10) / 10, unit: "ml" };
  if (unitRaw === "kg") return { amount: Math.round(amount * 1000 * 10) / 10, unit: "g" };
  return { amount, unit: unitRaw === "ml" ? "ml" : "g" };
}

function sanitiseSearchTerm(raw: string): string {
  return raw.replace(/[+\-=&|><!(){}[\]^"~*?:\\/]/g, " ").replace(/\s+/g, " ").trim();
}

function normaliseBrand(raw: unknown): string | undefined {
  let candidate: string | undefined;
  let fromTag = false;
  if (Array.isArray(raw)) {
    const first = raw.find((v): v is string => typeof v === "string" && v.trim().length > 0);
    candidate = first?.trim();
    fromTag = true;
  } else if (typeof raw === "string") {
    candidate = raw
      .split(",")
      .map((s) => s.trim())
      .find((s) => s.length > 0);
  }
  if (!candidate) return undefined;
  const hasPrefix = /^[a-z]{2}:/i.test(candidate);
  if (hasPrefix) {
    candidate = candidate.replace(/^[a-z]{2}:/i, "");
    fromTag = true;
  }
  if (fromTag) candidate = candidate.replace(/-/g, " ");
  candidate = candidate.replace(/\s+/g, " ").trim();
  if (!candidate) return undefined;
  if (candidate === candidate.toLowerCase()) {
    candidate = candidate.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }
  return candidate;
}

const MACRO_NUTRIMENT_KEYS = [
  "energy-kcal_100g",
  "energy-kj_100g",
  "energy_100g",
  "proteins_100g",
  "carbohydrates_100g",
  "fat_100g",
] as const;

function hasAnyMacroField(nutriments: unknown): boolean {
  if (!nutriments || typeof nutriments !== "object") return false;
  const n = nutriments as Record<string, unknown>;
  return MACRO_NUTRIMENT_KEYS.some((key) => {
    const val = n[key];
    return val !== null && val !== undefined && val !== "" && Number.isFinite(Number(val));
  });
}

function passesMacroSanityCheck(nutriments: unknown): boolean {
  if (!nutriments || typeof nutriments !== "object") return false;
  const n = nutriments as Record<string, unknown>;
  const kcal = extractKcal100g(n);
  const protein = Math.max(0, num(n["proteins_100g"]));
  const carbs = Math.max(0, num(n["carbohydrates_100g"]));
  const fat = Math.max(0, num(n["fat_100g"]));

  if (protein + carbs + fat > 105) return false;
  if (kcal > 950) return false;
  if (4 * protein + 9 * fat > kcal * 1.35 + 15) return false;
  if (kcal === 0 && (protein + fat >= 5 || carbs >= 15)) return false;

  const atwater = 4 * protein + 4 * carbs + 9 * fat;
  if (kcal >= 120 && atwater < kcal * 0.25) return false;

  return true;
}

function normaliseDedupText(raw: string | null | undefined): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractKcalFromDescription(desc: string | null | undefined): number {
  const m = String(desc || "").match(/Calories:\s*([\d.]+)\s*kcal/i);
  return m ? Math.round(parseFloat(m[1])) : 0;
}

function deduplicateFoodHits(hits: any[]): any[] {
  const bestByKey = new Map<string, any>();
  const scoreHit = (h: any): number => {
    let score = 0;
    if (String(h?.food_id || "").startsWith("cofid:")) score += 100;
    if (h?.brand_name) score += 10;
    if (h?.image_url) score += 5;
    return score;
  };

  for (const hit of hits) {
    const kcal = extractKcalFromDescription(hit?.food_description);
    const kcalBucket = Math.round(kcal / 5) * 5;
    const key = `${normaliseDedupText(hit?.food_name)}|${normaliseDedupText(hit?.brand_name)}|${kcalBucket}`;
    const existing = bestByKey.get(key);
    if (!existing || scoreHit(hit) > scoreHit(existing)) {
      bestByKey.set(key, hit);
    }
  }
  return Array.from(bestByKey.values());
}

const BEVERAGE_CATEGORY_SLUGS = new Set([
  "en:beverages",
  "en:sodas",
  "en:diet-sodas",
  "en:colas",
  "en:waters",
  "en:sparkling-waters",
  "en:juices",
  "en:fruit-juices",
  "en:milks",
  "en:plant-milks",
  "en:drinks",
  "en:carbonated-drinks",
  "en:energy-drinks",
  "en:teas",
  "en:coffees",
  "en:iced-teas",
]);

const SOLID_FOOD_GUARD_REGEX =
  /\b(bar|bars|chocolate|biscuit|biscuits|cookie|cookies|cake|cakes|powder|powders|oats|oatmeal|yoghurt|yogurt|cheese|melon|chestnut|sauce|sauces|spread|ice cream|gelato|sorbet|pudding|mousse|sweet|sweets|candy|gummy|gummies|tablet|tablets|capsule|capsules|crisp|crisps)\b/i;

const BEVERAGE_KEYWORD_REGEX =
  /\b(diet coke|coca[- ]?cola|coke zero|pepsi|fanta|sprite|7up|dr pepper|irn[- ]?bru|lucozade|red bull|monster|cola|lemonade|tonic|squash|cordial|smoothie|espresso|latte|cappuccino|americano|sparkling water|mineral water|spring water|energy drink|protein shake|soft drink|fizzy drink)\b/i;

function isBeverageProduct(p: any): boolean {
  if (typeof p?.is_liquid === "boolean") return p.is_liquid;
  if (p?.nutrition_data_per === "100ml") return true;
  if (String(p?.serving_quantity_unit || "").toLowerCase() === "ml") return true;

  const categories: string[] = Array.isArray(p?.categories_tags) ? p.categories_tags : [];
  if (
    categories.some((tag) => {
      const lower = String(tag).toLowerCase();
      return (
        BEVERAGE_CATEGORY_SLUGS.has(lower) ||
        lower.endsWith(":beverages") ||
        lower.endsWith(":sodas") ||
        lower.endsWith(":carbonated-drinks") ||
        lower.endsWith(":waters")
      );
    })
  ) {
    return true;
  }

  const qtyOrServing = `${String(p?.quantity || "")} ${String(p?.serving_size || "")}`;
  if (/\b\d+(?:\.\d+)?\s*(?:ml|cl|l)\b/i.test(qtyOrServing)) {
    return true;
  }

  const nameText = `${String(p?.product_name || "")} ${String(p?.product_name_en || "")} ${String(p?.generic_name || "")}`.trim();
  if (nameText && !SOLID_FOOD_GUARD_REGEX.test(nameText) && BEVERAGE_KEYWORD_REGEX.test(nameText)) {
    return true;
  }

  return false;
}

function buildBarcodeCandidates(rawBarcode: string): string[] {
  const clean = rawBarcode.replace(/^off:/i, "").replace(/\s+/g, "").trim();
  if (!clean) return [];
  const candidates = [clean];
  if (/^\d{12}$/.test(clean)) {
    candidates.push(`0${clean}`);
  } else if (/^0\d{12}$/.test(clean)) {
    candidates.push(clean.slice(1));
  }
  return Array.from(new Set(candidates));
}

async function searchOffUkLocal(
  adminDb: ReturnType<typeof createClient>,
  query: string,
  limit: number
) {
  const clean = sanitiseSearchTerm(query);
  if (!clean) return [];
  try {
    const { data, error } = await adminDb.rpc("search_off_uk_products", {
      search_query: clean,
      match_limit: limit,
    });
    if (error || !Array.isArray(data)) {
      if (error) console.warn("[food-lookup] off_uk_products search degraded:", error.message);
      return [];
    }
    return data.map((row: any) => {
      const isLiquid = isBeverageProduct(row);
      const unit = isLiquid ? "ml" : "g";
      return {
        food_id: `off:${String(row.barcode)}`,
        food_name: String(row.product_name),
        brand_name: normaliseBrand(row.brands),
        food_type: "Brand",
        food_description: `Per 100${unit} - Calories: ${Math.round(num(row.calories_kcal))}kcal | Fat: ${round1(num(row.fat_g))}g | Carbs: ${round1(num(row.carbs_g))}g | Protein: ${round1(num(row.protein_g))}g`,
        image_url: enforceHttps(row.image_url || null),
      };
    });
  } catch (err) {
    console.warn("[food-lookup] off_uk_products search exception:", err);
    return [];
  }
}

async function searchOffBranded(query: string) {
  const clean = sanitiseSearchTerm(query);
  if (!clean) return [];
  const url = new URL("https://search.openfoodfacts.org/search");
  url.searchParams.set("q", `(${clean}) AND countries:"en:united-kingdom"`);
  url.searchParams.set("page_size", "15");
  url.searchParams.set("fields", OFF_SEARCH_FIELDS);
  try {
    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": OFF_USER_AGENT },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const hits = Array.isArray(data?.hits) ? data.hits : [];
    return hits
      .filter(
        (h: any) =>
          h?.code &&
          (h?.product_name || h?.product_name_en || h?.generic_name) &&
          hasAnyMacroField(h?.nutriments) &&
          passesMacroSanityCheck(h?.nutriments)
      )
      .slice(0, 12)
      .map((h: any) => {
        const n = h.nutriments || {};
        const unit = isBeverageProduct(h) ? "ml" : "g";
        return {
          food_id: `off:${String(h.code)}`,
          food_name: String(h.product_name || h.product_name_en || h.generic_name),
          brand_name: normaliseBrand(h.brands),
          food_type: "Brand",
          food_description: `Per 100${unit} - Calories: ${Math.round(extractKcal100g(n))}kcal | Fat: ${round1(num(n.fat_100g))}g | Carbs: ${round1(num(n.carbohydrates_100g))}g | Protein: ${round1(num(n.proteins_100g))}g`,
          image_url: enforceHttps(h.image_front_url || h.image_url || null),
        };
      });
  } catch (err) {
    console.warn("[food-lookup] OFF Search-a-licious degraded:", err);
    return [];
  }
}

function mapCofidRowToFood(row: any) {
  const unit = row.is_liquid ? "ml" : "g";
  const servings: any[] = [
    {
      serving_id: `100${unit}`,
      serving_description: `100 ${unit}`,
      metric_serving_amount: "100.000",
      metric_serving_unit: unit,
      calories: String(Math.round(num(row.calories_kcal))),
      carbohydrate: String(round1(num(row.carbs_g))),
      protein: String(round1(num(row.protein_g))),
      fat: String(round1(num(row.fat_g))),
      saturated_fat: String(round1(num(row.saturated_fat_g))),
      sugar: String(round1(num(row.sugar_g))),
      sodium: String(Math.round(num(row.sodium_mg))),
    },
  ];
  const defAmt = num(row.default_serving_g);
  if (defAmt > 0 && defAmt !== 100) {
    const scale = defAmt / 100;
    servings.unshift({
      serving_id: `default_${defAmt}${unit}`,
      serving_description: row.default_serving_desc || `${defAmt}${unit}`,
      metric_serving_amount: String(defAmt),
      metric_serving_unit: unit,
      calories: String(Math.round(num(row.calories_kcal) * scale)),
      carbohydrate: String(round1(num(row.carbs_g) * scale)),
      protein: String(round1(num(row.protein_g) * scale)),
      fat: String(round1(num(row.fat_g) * scale)),
      saturated_fat: String(round1(num(row.saturated_fat_g) * scale)),
      sugar: String(round1(num(row.sugar_g) * scale)),
      sodium: String(Math.round(num(row.sodium_mg) * scale)),
    });
  }
  if (row.is_liquid) {
    const existingAmounts = new Set(
      servings.map((s) => Math.round(Number(s.metric_serving_amount) || 0))
    );
    const liquidPresets: { id: string; desc: string; ml: number }[] = [
      { id: "330ml_can", desc: "330ml can", ml: 330 },
      { id: "500ml_bottle", desc: "500ml bottle", ml: 500 },
      { id: "250ml_glass", desc: "250ml glass", ml: 250 },
    ];
    for (const preset of liquidPresets) {
      if (!existingAmounts.has(preset.ml)) {
        const scale = preset.ml / 100;
        servings.push({
          serving_id: preset.id,
          serving_description: preset.desc,
          metric_serving_amount: String(preset.ml),
          metric_serving_unit: "ml",
          calories: String(Math.round(num(row.calories_kcal) * scale)),
          carbohydrate: String(round1(num(row.carbs_g) * scale)),
          protein: String(round1(num(row.protein_g) * scale)),
          fat: String(round1(num(row.fat_g) * scale)),
          saturated_fat: String(round1(num(row.saturated_fat_g) * scale)),
          sugar: String(round1(num(row.sugar_g) * scale)),
          sodium: String(Math.round(num(row.sodium_mg) * scale)),
        });
      }
    }
  }
  return {
    food_id: `cofid:${row.food_code}`,
    food_name: row.food_name,
    food_type: "Generic",
    image_url: null,
    servings: { serving: servings },
  };
}

const ALLOWED_UK_SERVING_WORDS = new Set([
  "bar", "bars", "slice", "slices", "pot", "pots", "pack", "packs",
  "packet", "packets", "pouch", "pouches", "sachet", "sachets",
  "bag", "bags", "bottle", "bottles", "can", "cans", "tin", "tins",
  "scoop", "scoops", "biscuit", "biscuits", "piece", "pieces",
  "egg", "eggs", "wrap", "wraps", "roll", "rolls", "bun", "buns",
  "burger", "burgers", "fillet", "fillets", "rasher", "rashers",
  "sausage", "sausages", "tablet", "tablets", "capsule", "capsules",
  "cup", "cups", "glass", "glasses", "bowl", "bowls",
  "handful", "handfuls", "tbsp", "tsp", "serving", "servings",
  "portion", "portions", "small", "medium", "large", "half", "whole",
  "g", "kg", "ml", "l", "litre", "litres", "oz", "fl",
  "per", "of", "approx", "about", "each",
]);

function sanitiseUkServingLabel(
  raw: string | null | undefined,
  amount: number,
  unit: "g" | "ml"
): string {
  const trimmed = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  const cleanAmount = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 10) / 10 : 0;
  const fallback = cleanAmount > 0 ? `1 serving (${cleanAmount}${unit})` : "1 serving";
  if (!trimmed) return fallback;
  if (/[^\x00-\x7F]/.test(trimmed)) return fallback;
  const words = trimmed.match(/[a-zA-Z]+/g) ?? [];
  if (words.length === 0) return trimmed;
  return words.every((w) => ALLOWED_UK_SERVING_WORDS.has(w.toLowerCase())) ? trimmed : fallback;
}

function mapOffUkRowToFood(row: any) {
  const isLiquid = isBeverageProduct(row);
  const baseUnit = isLiquid ? "ml" : "g";
  const kcal100 = num(row.calories_kcal);
  const carbs100 = num(row.carbs_g);
  const protein100 = num(row.protein_g);
  const fat100 = num(row.fat_g);
  const satFat100 = num(row.saturated_fat_g);
  const sugar100 = num(row.sugar_g);
  const sodium100 = Math.round(num(row.sodium_mg));

  const buildScaled = (id: string, desc: string, amount: number, unit: "ml" | "g") => {
    const scale = amount / 100;
    return {
      serving_id: id,
      serving_description: desc,
      metric_serving_amount: String(amount),
      metric_serving_unit: unit,
      calories: String(Math.round(kcal100 * scale)),
      carbohydrate: String(round1(carbs100 * scale)),
      protein: String(round1(protein100 * scale)),
      fat: String(round1(fat100 * scale)),
      saturated_fat: String(round1(satFat100 * scale)),
      sugar: String(round1(sugar100 * scale)),
      sodium: String(Math.round(sodium100 * scale)),
    };
  };

  const servings: any[] = [
    {
      serving_id: `100${baseUnit}`,
      serving_description: `100 ${baseUnit}`,
      metric_serving_amount: "100.000",
      metric_serving_unit: baseUnit,
      calories: String(Math.round(kcal100)),
      carbohydrate: String(round1(carbs100)),
      protein: String(round1(protein100)),
      fat: String(round1(fat100)),
      saturated_fat: String(round1(satFat100)),
      sugar: String(round1(sugar100)),
      sodium: String(sodium100),
    },
  ];

  const qtyAmount = num(row.serving_quantity);
  const parsedPack = qtyAmount > 0 ? { amount: qtyAmount, unit: baseUnit as "ml" | "g" } : parsePackSize(row.serving_size || row.quantity);
  if (parsedPack && parsedPack.amount > 0 && parsedPack.amount !== 100) {
    const unitForPack = isLiquid ? "ml" : parsedPack.unit;
    const desc = row.serving_size?.trim()
      ? sanitiseUkServingLabel(row.serving_size, parsedPack.amount, unitForPack)
      : unitForPack === "ml"
        ? parsedPack.amount === 330
          ? "330ml can"
          : parsedPack.amount === 500
            ? "500ml bottle"
            : `${parsedPack.amount}ml`
        : `1 serving (${parsedPack.amount}g)`;
    servings.unshift(buildScaled(`pack_${parsedPack.amount}${unitForPack}`, desc, parsedPack.amount, unitForPack));
  }

  if (isLiquid) {
    const existing = new Set(servings.map((s) => Math.round(Number(s.metric_serving_amount) || 0)));
    if (!existing.has(330)) servings.push(buildScaled("330ml_can", "330ml can", 330, "ml"));
    if (!existing.has(500)) servings.push(buildScaled("500ml_bottle", "500ml bottle", 500, "ml"));
    if (!existing.has(250)) servings.push(buildScaled("250ml_glass", "250ml glass", 250, "ml"));
  }

  return {
    food_id: `off:${String(row.barcode)}`,
    food_name: String(row.product_name),
    brand_name: normaliseBrand(row.brands),
    food_type: "Brand",
    image_url: enforceHttps(row.image_url || null),
    servings: { serving: servings },
  };
}

function mapOffProductToFood(p: any, fallbackCode: string) {
  const n = p?.nutriments || {};
  const isLiquid = isBeverageProduct(p);
  const baseUnit = isLiquid ? "ml" : "g";

  const kcal100 = extractKcal100g(n);
  const carbs100 = num(n.carbohydrates_100g);
  const protein100 = num(n.proteins_100g);
  const fat100 = num(n.fat_100g);
  const satFat100 = num(n["saturated-fat_100g"]);
  const sugar100 = num(n.sugars_100g);
  const sodium100 = extractSodiumMg100g(n);

  const buildScaledServing = (
    servingId: string,
    description: string,
    amount: number,
    unit: "ml" | "g"
  ) => {
    const scale = amount / 100;
    return {
      serving_id: servingId,
      serving_description: description,
      metric_serving_amount: String(amount),
      metric_serving_unit: unit,
      calories: String(Math.round(kcal100 * scale)),
      carbohydrate: String(round1(carbs100 * scale)),
      protein: String(round1(protein100 * scale)),
      fat: String(round1(fat100 * scale)),
      saturated_fat: String(round1(satFat100 * scale)),
      sugar: String(round1(sugar100 * scale)),
      sodium: String(Math.round(sodium100 * scale)),
    };
  };

  const servings: any[] = [
    {
      serving_id: `100${baseUnit}`,
      serving_description: `100 ${baseUnit}`,
      metric_serving_amount: "100.000",
      metric_serving_unit: baseUnit,
      calories: String(Math.round(kcal100)),
      carbohydrate: String(round1(carbs100)),
      protein: String(round1(protein100)),
      fat: String(round1(fat100)),
      saturated_fat: String(round1(satFat100)),
      sugar: String(round1(sugar100)),
      sodium: String(sodium100),
    },
  ];

  const qtyAmount = num(p?.serving_quantity);
  const qtyUnit: "ml" | "g" =
    String(p?.serving_quantity_unit || "").toLowerCase() === "ml" || isLiquid ? "ml" : baseUnit;
  const parsedPack = qtyAmount > 0 ? { amount: qtyAmount, unit: qtyUnit } : parsePackSize(p?.serving_size || p?.quantity);

  if (parsedPack && parsedPack.amount > 0 && parsedPack.amount !== 100) {
    const unitForPack = isLiquid ? "ml" : parsedPack.unit;
    const scale = parsedPack.amount / 100;
    const hasServingNutriments =
      n["energy-kcal_serving"] !== null &&
      n["energy-kcal_serving"] !== undefined &&
      n["energy-kcal_serving"] !== "" &&
      Number.isFinite(Number(n["energy-kcal_serving"])) &&
      qtyAmount > 0;
    servings.unshift({
      serving_id: `pack_${parsedPack.amount}${unitForPack}`,
      serving_description:
        p?.serving_size?.trim()
          ? sanitiseUkServingLabel(p.serving_size, parsedPack.amount, unitForPack)
          : (unitForPack === "ml"
              ? parsedPack.amount === 330
                ? "330ml can"
                : parsedPack.amount === 500
                  ? "500ml bottle"
                  : `${parsedPack.amount}ml`
              : `1 serving (${parsedPack.amount}g)`),
      metric_serving_amount: String(parsedPack.amount),
      metric_serving_unit: unitForPack,
      calories: String(Math.round(hasServingNutriments ? num(n["energy-kcal_serving"]) : kcal100 * scale)),
      carbohydrate: String(hasServingNutriments ? num(n.carbohydrates_serving) : round1(carbs100 * scale)),
      protein: String(hasServingNutriments ? num(n.proteins_serving) : round1(protein100 * scale)),
      fat: String(hasServingNutriments ? num(n.fat_serving) : round1(fat100 * scale)),
      saturated_fat: String(hasServingNutriments ? num(n["saturated-fat_serving"]) : round1(satFat100 * scale)),
      sugar: String(hasServingNutriments ? num(n.sugars_serving) : round1(sugar100 * scale)),
      sodium: String(hasServingNutriments ? Math.round(num(n.sodium_serving) * 1000) : Math.round(sodium100 * scale)),
    });
  }

  if (isLiquid) {
    const existingAmounts = new Set(servings.map((s) => Math.round(Number(s.metric_serving_amount) || 0)));
    if (!existingAmounts.has(330)) servings.push(buildScaledServing("330ml_can", "330ml can", 330, "ml"));
    if (!existingAmounts.has(500)) servings.push(buildScaledServing("500ml_bottle", "500ml bottle", 500, "ml"));
    if (!existingAmounts.has(250)) servings.push(buildScaledServing("250ml_glass", "250ml glass", 250, "ml"));
  }

  const resolvedName =
    (typeof p?.product_name === "string" && p.product_name.trim()) ||
    (typeof p?.product_name_en === "string" && p.product_name_en.trim()) ||
    (typeof p?.generic_name === "string" && p.generic_name.trim()) ||
    "Unknown Product";

  return {
    food_id: `off:${String(p?.code || fallbackCode)}`,
    food_name: resolvedName,
    brand_name: normaliseBrand(p?.brands),
    food_type: "Brand",
    image_url: enforceHttps(p?.image_front_url || p?.image_url || null),
    servings: { serving: servings },
  };
}

async function checkExternalRateLimit(
  adminDb: ReturnType<typeof createClient>,
  userId: string
): Promise<"allowed" | "throttled" | "unavailable"> {
  const { data: allowed, error } = await adminDb.rpc("increment_rate_limit", {
    p_user_id: userId,
    p_endpoint: "food-lookup-external",
    p_limit: 10,
    p_window_seconds: 60,
  });
  if (error) {
    console.error("[food-lookup] External rate limit RPC error:", error.message);
    return "unavailable";
  }
  return allowed === false ? "throttled" : "allowed";
}

type BarcodeLookupResult =
  | { kind: "found"; food: any }
  | { kind: "not_found" }
  | { kind: "throttled" }
  | { kind: "unavailable" };

async function fetchOffProduct(
  barcode: string,
  adminDb: ReturnType<typeof createClient>,
  userId: string
): Promise<BarcodeLookupResult> {
  const candidates = buildBarcodeCandidates(barcode);
  if (candidates.length === 0) return { kind: "not_found" };

  // 1. Check 90-day read-through barcode_cache
  try {
    const { data: cachedRows } = await adminDb
      .from("barcode_cache")
      .select("barcode, raw_payload, hit_count")
      .in("barcode", candidates)
      .gt("expires_at", new Date().toISOString())
      .limit(1);

    const hit = Array.isArray(cachedRows) && cachedRows.length > 0 ? cachedRows[0] : null;
    if (hit && hit.raw_payload && typeof hit.raw_payload === "object") {
      void adminDb
        .from("barcode_cache")
        .update({
          hit_count: Number(hit.hit_count || 0) + 1,
          last_hit_at: new Date().toISOString(),
        })
        .eq("barcode", hit.barcode)
        .then(() => {}, () => {});

      return { kind: "found", food: mapOffProductToFood(hit.raw_payload, String(hit.barcode)) };
    }
  } catch (cacheErr) {
    console.warn("[food-lookup] barcode_cache read degraded:", cacheErr);
  }

  // 2. Check pre-seeded local public.off_uk_products
  try {
    const { data: seededRows } = await adminDb
      .from("off_uk_products")
      .select(
        "barcode, product_name, brands, quantity, serving_size, serving_quantity, nutrition_data_per, calories_kcal, protein_g, carbs_g, fat_g, saturated_fat_g, sugar_g, fibre_g, sodium_mg, is_liquid, image_url, categories_tags"
      )
      .in("barcode", candidates)
      .limit(1);

    const seeded = Array.isArray(seededRows) && seededRows.length > 0 ? seededRows[0] : null;
    if (seeded) {
      return { kind: "found", food: mapOffUkRowToFood(seeded) };
    }
  } catch (seedErr) {
    console.warn("[food-lookup] off_uk_products read degraded:", seedErr);
  }

  // 3. Enforce external rate limit strictly before calling live Open Food Facts v2 API
  const extStatus = await checkExternalRateLimit(adminDb, userId);
  if (extStatus === "throttled") return { kind: "throttled" };
  if (extStatus === "unavailable") return { kind: "unavailable" };

  for (const code of candidates) {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_PRODUCT_FIELDS}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(8000),
          headers: { "User-Agent": OFF_USER_AGENT },
        });
        if (!res.ok) {
          if (res.status === 404) break;
          return { kind: "not_found" };
        }
        const data = await res.json();
        if (data?.status === 1 && data?.product) {
          if (
            hasAnyMacroField(data.product?.nutriments) &&
            passesMacroSanityCheck(data.product?.nutriments)
          ) {
            const now = new Date();
            const expiresAt = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
            const canonicalCode = String(data.product?.code || code).trim() || code;
            void adminDb
              .from("barcode_cache")
              .upsert(
                {
                  barcode: canonicalCode,
                  raw_payload: data.product,
                  source: "open_food_facts",
                  fetched_at: now.toISOString(),
                  expires_at: expiresAt.toISOString(),
                  hit_count: 1,
                  last_hit_at: now.toISOString(),
                },
                { onConflict: "barcode" }
              )
              .then(() => {}, () => {});
          }
          return { kind: "found", food: mapOffProductToFood(data.product, code) };
        }
        break;
      } catch (err) {
        const isTimeout =
          err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
        if (isTimeout && attempt === 0) {
          console.warn("[food-lookup] OFF barcode fetch timed out; retrying once:", code);
          continue;
        }
        throw err;
      }
    }
  }
  return { kind: "not_found" };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let isBarcodeRequest = false;

  try {
    const rawText = await req.text();

    let body: any = {};
    try {
      body = JSON.parse(rawText);
    } catch (parseErr: any) {
      console.error("[food-lookup] JSON Parse Error on incoming body:", parseErr?.stack || parseErr);
    }

    const barcode = body.barcode || body.barcode_number || body.upc || body.gtin;
    if (barcode) {
      isBarcodeRequest = true;
    }
    const query = body.query || body.search || body.search_expression;
    const foodIdParam = body.food_id || body.foodId;

    if (!barcode && !query && !foodIdParam) {
      return Response.json(
        { error: "Missing required 'barcode', 'query', or 'food_id' parameter in request body" },
        { status: 400, headers: corsHeaders }
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return Response.json({ error: "Missing Authorization header" }, { status: 401, headers: corsHeaders });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return Response.json({ error: "Server configuration error." }, { status: 500, headers: corsHeaders });
    }

    const supabase = createClient(
      supabaseUrl,
      supabaseAnonKey,
      { global: { headers: { Authorization: authHeader } } }
    );
    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: userData, error: authErr } = await supabase.auth.getUser(token || undefined);
    if (authErr || !userData?.user) {
      return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
    }
    const userId = userData.user.id;

    const { data: banProfile, error: banErr } = await adminDb
      .from("profiles")
      .select("is_banned, banned_reason")
      .eq("id", userId)
      .maybeSingle();

    if (banErr) {
      console.error("[food-lookup] Ban check error:", banErr.message);
      return Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      );
    }
    if (banProfile?.is_banned) {
      return Response.json(
        {
          error:
            banProfile.banned_reason ||
            "Your account has been suspended. Please contact support.",
        },
        { status: 403, headers: corsHeaders }
      );
    }

    // Local rate limit upfront (60/60s for local Postgres lookups)
    const { data: localAllowed, error: localRpcError } = await adminDb.rpc(
      "increment_rate_limit",
      {
        p_user_id: userId,
        p_endpoint: "food-lookup-local",
        p_limit: 60,
        p_window_seconds: 60,
      }
    );

    if (localRpcError) {
      console.error("[food-lookup] Local rate limit check error:", localRpcError);
      return Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      );
    }
    if (localAllowed === false) {
      return Response.json(
        { error: "Too Many Requests. Please wait a moment before trying again." },
        { status: 429, headers: corsHeaders }
      );
    }

    // 1. Barcode Lookup (barcode_cache -> off_uk_products -> external OFF v2)
    if (barcode) {
      const cleanBarcode = String(barcode).trim();
      const res = await fetchOffProduct(cleanBarcode, adminDb, userId);
      if (res.kind === "throttled") {
        return Response.json(
          { error: "Too many barcode lookups right now. Please wait a moment before trying again." },
          { status: 429, headers: corsHeaders }
        );
      }
      if (res.kind === "unavailable") {
        return Response.json(
          { error: "Service temporarily unavailable. Please try again shortly." },
          { status: 503, headers: corsHeaders }
        );
      }
      if (res.kind === "found") {
        return Response.json(
          { food: res.food, image_url: res.food.image_url },
          { status: 200, headers: corsHeaders }
        );
      }
      return Response.json({ food: null, foods: { food: [] } }, { status: 200, headers: corsHeaders });
    }

    // 2. Detail Lookup (cofid: | off: | 8-14 digit barcode)
    if (foodIdParam) {
      const rawId = String(foodIdParam).trim();
      if (rawId.startsWith("cofid:")) {
        const foodCode = rawId.slice("cofid:".length);
        const { data: row, error: cofidErr } = await supabase
          .from("uk_cofid_foods")
          .select("*")
          .eq("food_code", foodCode)
          .maybeSingle();

        if (cofidErr) {
          console.error("[food-lookup] CoFID detail error:", cofidErr.message);
          return Response.json({ food: null }, { status: 200, headers: corsHeaders });
        }
        if (!row) {
          return Response.json({ food: null }, { status: 200, headers: corsHeaders });
        }
        const food = mapCofidRowToFood(row);
        return Response.json({ food, image_url: null }, { status: 200, headers: corsHeaders });
      }

      if (rawId.startsWith("off:") || /^\d{8,14}$/.test(rawId)) {
        const res = await fetchOffProduct(rawId, adminDb, userId);
        if (res.kind === "throttled") {
          return Response.json(
            { error: "Too many product detail lookups right now. Please wait a moment." },
            { status: 429, headers: corsHeaders }
          );
        }
        if (res.kind === "unavailable") {
          return Response.json(
            { error: "Service temporarily unavailable. Please try again shortly." },
            { status: 503, headers: corsHeaders }
          );
        }
        if (res.kind === "found") {
          return Response.json(
            { food: res.food, image_url: res.food.image_url },
            { status: 200, headers: corsHeaders }
          );
        }
        return Response.json({ food: null }, { status: 200, headers: corsHeaders });
      }

      return Response.json({ food: null }, { status: 200, headers: corsHeaders });
    }

    // 3. Text Search (local uk_cofid_foods + local off_uk_products in parallel;
    //    live OFF Search-a-licious fallback ONLY when source_mode === 'all' and local off_uk_products < 3)
    const searchExpr = String(query || "").trim();
    const sourceMode = body.source_mode === "all" ? "all" : "local_only";
    const limit = Math.min(25, Math.max(1, Number(body.max_results) || 15));

    const [cofidRes, localOffHits] = await Promise.all([
      supabase.rpc("search_uk_cofid_foods", {
        search_query: searchExpr,
        match_limit: Math.min(limit, 12),
      }),
      searchOffUkLocal(adminDb, searchExpr, Math.min(limit, 12)),
    ]);

    if (cofidRes.error) {
      console.error("[food-lookup] CoFID search error:", cofidRes.error.message);
    }

    const cofidHits = (Array.isArray(cofidRes.data) ? cofidRes.data : []).map((row: any) => {
      const unit = row.is_liquid ? "ml" : "g";
      return {
        food_id: `cofid:${row.food_code}`,
        food_name: row.food_name,
        food_type: "Generic",
        food_description: `Per 100${unit} - Calories: ${Math.round(num(row.calories_kcal))}kcal | Fat: ${round1(num(row.fat_g))}g | Carbs: ${round1(num(row.carbs_g))}g | Protein: ${round1(num(row.protein_g))}g`,
        image_url: null,
      };
    });

    let liveOffHits: any[] = [];
    if (sourceMode === "all" && localOffHits.length < 3) {
      const extStatus = await checkExternalRateLimit(adminDb, userId);
      if (extStatus === "allowed") {
        liveOffHits = await searchOffBranded(searchExpr);
      }
    }

    const merged = deduplicateFoodHits([...cofidHits, ...localOffHits, ...liveOffHits]).slice(0, limit);
    return Response.json({ foods: { food: merged } }, { status: 200, headers: corsHeaders });
  } catch (error) {
    const err = error as Error;
    console.error("[food-lookup] Unexpected error:", err.message);
    const clientErrMsg = isBarcodeRequest
      ? "We could not find this barcode right now. Please try searching by name."
      : "An unexpected error occurred during food lookup. Please try searching by name.";
    return new Response(
      JSON.stringify({ error: clientErrMsg }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  }
});
