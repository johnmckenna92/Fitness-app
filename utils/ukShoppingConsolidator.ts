import { ChecklistItem, ChecklistSection } from "../types/database";

export const UK_SUPERMARKET_AISLES = [
  "Fresh Produce",
  "Meat, Poultry & Fish",
  "Dairy & Eggs",
  "Bakery & Grains",
  "Tins, Jars & Dry Store",
  "Frozen",
  "Spices, Oils & Sauces",
  "Other",
] as const;

export type UkSupermarketAisle = (typeof UK_SUPERMARKET_AISLES)[number];

type UnitFamily =
  | "g"
  | "ml"
  | "tbsp"
  | "tsp"
  | "tin"
  | "pack"
  | "slice"
  | "clove"
  | "scoop"
  | "bunch"
  | "handful"
  | "count"
  | "unitless";

interface ParsedIngredient {
  qty: number;
  unitFamily: UnitFamily;
  canonicalName: string;
  displayName: string;
  itemKey: string;
}

const IRREGULAR_SINGULARS: Record<string, string> = {
  strawberries: "strawberry",
  blueberries: "blueberry",
  raspberries: "raspberry",
  berries: "berry",
  tomatoes: "tomato",
  potatoes: "potato",
  bunches: "bunch",
  leaves: "leaf",
  halves: "half",
  cloves: "clove",
  slices: "slice",
  loaves: "loaf",
};

const IRREGULAR_PLURALS: Record<string, string> = {
  strawberry: "strawberries",
  blueberry: "blueberries",
  raspberry: "raspberries",
  berry: "berries",
  tomato: "tomatoes",
  potato: "potatoes",
  bunch: "bunches",
  leaf: "leaves",
  half: "halves",
};

const COUNTABLE_SINGULAR_WORDS = new Set([
  "apple", "egg", "banana", "avocado", "courgette", "aubergine", "onion",
  "carrot", "pepper", "tomato", "potato", "mushroom", "fillet", "breast",
  "sausage", "medallion", "crumpet", "wrap", "bagel", "muffin", "pitta",
  "lemon", "lime", "cucumber", "clove", "slice", "tin", "can", "pack",
  "scoop", "cake",
]);

function singulariseWord(word: string): string {
  const lower = word.toLowerCase();
  if (IRREGULAR_SINGULARS[lower]) return IRREGULAR_SINGULARS[lower];
  if (lower.endsWith("ies") && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("oes") && lower.length > 4) return lower.slice(0, -2);
  if (
    lower.endsWith("s") &&
    !lower.endsWith("ss") &&
    !lower.endsWith("us") &&
    !lower.endsWith("is") &&
    lower.length > 3
  ) {
    return lower.slice(0, -1);
  }
  return lower;
}

function pluraliseWord(word: string): string {
  const lower = word.toLowerCase();
  if (IRREGULAR_PLURALS[lower]) return IRREGULAR_PLURALS[lower];
  if (lower.endsWith("s")) return word;
  if (/(ch|sh|x|z)$/i.test(lower)) return `${word}es`;
  if (/[^aeiou]y$/i.test(lower)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

function normaliseNameForKey(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = cleaned.split(" ").filter(Boolean);
  if (tokens.length === 0) return "";

  return tokens
    .map((tok, idx) => {
      const bare = tok.replace(/[^a-z0-9%-]/g, "");
      if (!bare) return tok;
      if (idx === tokens.length - 1 || COUNTABLE_SINGULAR_WORDS.has(singulariseWord(bare))) {
        return singulariseWord(bare);
      }
      return bare;
    })
    .join(" ")
    .trim();
}

function pluraliseDisplayName(displayName: string, qty: number, unitFamily: UnitFamily): string {
  const trimmed = displayName.trim();
  if (!trimmed) return trimmed;
  const shouldPluralise =
    (unitFamily === "count" && qty > 1) ||
    ((unitFamily === "g" || unitFamily === "ml") && qty > 100);
  if (!shouldPluralise) return trimmed;

  const parts = trimmed.split(/\s+/);
  const lastIdx = parts.length - 1;
  const last = parts[lastIdx];
  const bare = last.toLowerCase().replace(/[^a-z]/g, "");
  if (COUNTABLE_SINGULAR_WORDS.has(bare) && !last.endsWith("s")) {
    parts[lastIdx] = pluraliseWord(last);
    return parts.join(" ");
  }
  return trimmed;
}

function formatNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.?0+$/, "");
}

const LIQUID_VOLUME_REGEX =
  /\b(olive oil|rapeseed oil|sesame oil|vegetable oil|sunflower oil|coconut oil|soy sauce|vinegar|honey|maple syrup|milk|cream|stock|passata|lemon juice|lime juice|sriracha|hot sauce|worcestershire|dressing)\b/i;

function parseUnitToken(rawUnit: string): { family: UnitFamily; factor: number } | null {
  const u = rawUnit.toLowerCase().replace(/\.$/, "");
  if (u === "g" || u === "gram" || u === "grams") return { family: "g", factor: 1 };
  if (u === "kg" || u === "kilogram" || u === "kilograms") return { family: "g", factor: 1000 };
  if (u === "ml" || u === "millilitre" || u === "millilitres") return { family: "ml", factor: 1 };
  if (u === "l" || u === "litre" || u === "litres") return { family: "ml", factor: 1000 };
  if (u === "tbsp" || u === "tablespoon" || u === "tablespoons") return { family: "tbsp", factor: 1 };
  if (u === "tsp" || u === "teaspoon" || u === "teaspoons") return { family: "tsp", factor: 1 };
  if (u === "tin" || u === "tins" || u === "can" || u === "cans") return { family: "tin", factor: 1 };
  if (u === "pack" || u === "packs" || u === "packet" || u === "packets") return { family: "pack", factor: 1 };
  if (u === "slice" || u === "slices") return { family: "slice", factor: 1 };
  if (u === "clove" || u === "cloves") return { family: "clove", factor: 1 };
  if (u === "scoop" || u === "scoops") return { family: "scoop", factor: 1 };
  if (u === "bunch" || u === "bunches") return { family: "bunch", factor: 1 };
  if (u === "handful" || u === "handfuls") return { family: "handful", factor: 1 };
  return null;
}

export function parseIngredientString(raw: string): ParsedIngredient | null {
  let clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return null;

  let trailingMult = 1;
  const multMatch = clean.match(/^(.*?)\s*\(x(\d+(?:\.\d+)?)\)\s*$/i);
  if (multMatch) {
    clean = multMatch[1].trim();
    const parsedMult = parseFloat(multMatch[2]);
    if (Number.isFinite(parsedMult) && parsedMult > 0) trailingMult = parsedMult;
  }

  const qtyUnitMatch = clean.match(
    /^(\d+(?:\.\d+)?)\s*(kg|grams?|g|ml|litres?|l|tablespoons?|tbsp|teaspoons?|tsp|tins?|cans?|packets?|packs?|slices?|cloves?|scoops?|bunches|bunch|handfuls?)\b\.?\s+(?:of\s+)?(.+)$/i
  );
  if (qtyUnitMatch) {
    const rawQty = parseFloat(qtyUnitMatch[1]);
    const unitInfo = parseUnitToken(qtyUnitMatch[2]);
    const name = qtyUnitMatch[3].trim();
    if (Number.isFinite(rawQty) && rawQty > 0 && unitInfo && name) {
      let qty = rawQty * unitInfo.factor * trailingMult;
      let family = unitInfo.family;
      if ((family === "tsp" || family === "tbsp") && LIQUID_VOLUME_REGEX.test(name)) {
        qty = qty * (family === "tbsp" ? 15 : 5);
        family = "ml";
      }
      const canonicalName = normaliseNameForKey(name);
      return {
        qty,
        unitFamily: family,
        canonicalName,
        displayName: name,
        itemKey: `${canonicalName}|${family}`,
      };
    }
  }

  const countMatch = clean.match(/^(\d+(?:\.\d+)?)\s+(?!-)(.+)$/);
  if (countMatch) {
    const rawQty = parseFloat(countMatch[1]);
    let name = countMatch[2].trim();
    const redundantUnitWeight = name.match(
      /^([a-z]+)\s*\(\s*\d+(?:\.\d+)?\s*(?:g|kg|ml|l)\s*\)\s+(.+)$/i
    );
    if (redundantUnitWeight) {
      const unitSing = singulariseWord(redundantUnitWeight[1]);
      const restName = redundantUnitWeight[2].trim();
      const restNorm = normaliseNameForKey(restName);
      if (unitSing && restNorm.split(" ").some((w) => w === unitSing || w === `${unitSing}s`)) {
        name = restName;
      }
    }
    if (Number.isFinite(rawQty) && rawQty > 0 && name) {
      const qty = rawQty * trailingMult;
      const canonicalName = normaliseNameForKey(name);
      return {
        qty,
        unitFamily: "count",
        canonicalName,
        displayName: name,
        itemKey: `${canonicalName}|count`,
      };
    }
  }

  const canonicalName = normaliseNameForKey(clean);
  return {
    qty: trailingMult,
    unitFamily: "unitless",
    canonicalName,
    displayName: clean,
    itemKey: `${canonicalName}|unitless`,
  };
}

export function deriveShoppingItemKey(text: string): string {
  const parsed = parseIngredientString(text);
  return parsed ? parsed.itemKey : text.trim().toLowerCase();
}

export function classifyUkSupermarketAisle(text: string): UkSupermarketAisle {
  const lower = text.toLowerCase();

  // 1. Explicit frozen items & ice cream / fries
  if (
    /\bfrozen\b|\bedamame\b|\bice cream\b|\bskin-on fries\b|\bpaprika fries\b|\bloaded skin-on fries\b/.test(
      lower
    )
  ) {
    return "Frozen";
  }

  // 2. Explicit compound-noun & phrase overrides (evaluated before generic single-word rules)
  if (/\bcoconut milk\b/.test(lower)) {
    return "Tins, Jars & Dry Store";
  }

  if (/\b(almond|oat|soya|soy)\s+(drink|milk)\b/.test(lower)) {
    return "Dairy & Eggs";
  }

  if (/\btomato\s+pur[ée]e\b/.test(lower)) {
    return "Tins, Jars & Dry Store";
  }

  if (
    /\b(egg noodles?|egg fried rice|potato gnocchi|potato burger roll|burger roll|burger bun|sandwich thin|pizza base|yoghurt.*flatbread|protein pancakes?|buttermilk pancakes?|cocoa protein oats|brioche|oatcakes?|crumpets?|fudge brownie|cookie dough|naan)\b/.test(
      lower
    )
  ) {
    return "Bakery & Grains";
  }

  if (
    /\b(chicken stock|beef stock|vegetable stock|fish sauce|oyster sauce|jalfrezi sauce|tikka masala sauce|curry paste|bbq sauce|chilli sauce|soy sauce|soy.*glaze|mayonnaise|mayo|rice vinegar|apple cider vinegar|balsamic vinegar)\b/.test(
      lower
    )
  ) {
    return "Spices, Oils & Sauces";
  }

  if (/\bwild rocket\b|\brocket & balsamic\b/.test(lower)) {
    return "Fresh Produce";
  }

  // Eggs must match before "chicken" (e.g. "Free-range chicken egg"), while keeping aubergine/eggplant in Fresh Produce
  if (/\b(eggs?|egg whites?)\b/.test(lower) && !/\b(aubergine|eggplant)\b/.test(lower)) {
    return "Dairy & Eggs";
  }

  if (/\b(tzatziki|babybel|plant patty|pea-protein plant patty)\b/.test(lower)) {
    return "Dairy & Eggs";
  }

  if (
    /\b(prawn crackers?|poppadom|biscuit crunch|protein blend|pea & rice protein|rice protein|whey isolate|cacao nibs|medjool dates?|dried apricots?|cashews?|sunflower seeds?|sesame seeds?|tahini|hazelnut spread|choc(?:olate)? spread|jalape[nñ]os? & crispy shallots)\b/.test(
      lower
    )
  ) {
    return "Tins, Jars & Dry Store";
  }

  // 3. Ordered general supermarket aisle rules
  if (
    /\b(tinned|tin|canned|can|passata|baked beans|chickpeas?|black beans|kidney beans|butter beans|lentils?|sweetcorn|peanut butter|almond butter|hummus|pesto|chia|flaxseed|pumpkin seeds?|almonds?|walnuts?|dark chocolate|cocoa|honey|maple syrup|whey|protein powder|pea protein|nutritional yeast)\b/.test(
      lower
    )
  ) {
    return "Tins, Jars & Dry Store";
  }

  if (
    /\b(olive oil|rapeseed oil|sesame oil|oil|soy sauce|mustard|sriracha|chilli sauce|vinegar|stock|salt|paprika|cumin|cinnamon|turmeric|oregano|thyme|rosemary|chilli flakes|black pepper|garlic powder|spice|seasoning)\b/.test(
      lower
    )
  ) {
    return "Spices, Oils & Sauces";
  }

  if (
    /\b(chicken|turkey|beef|pork|mince|steak|bacon|sausage|lamb|salmon|cod|haddock|mackerel|sea bass|prawns?|king prawns?|fish|venison|duck)\b/.test(
      lower
    )
  ) {
    return "Meat, Poultry & Fish";
  }

  if (
    /\b(milk|oat drink|almond drink|soya drink|yoghurt|yogurt|skyr|cottage cheese|cheddar|mozzarella|feta|halloumi|parmesan|parmigiano|cream cheese|butter|tofu|tempeh)\b/.test(
      lower
    )
  ) {
    return "Dairy & Eggs";
  }

  if (
    /\b(sourdough|bread|bagel|tortilla|wrap|muffin|crumpet|pitta|oats?|porridge|rice|quinoa|pasta|spaghetti|penne|couscous|rice cakes?|noodles?|granola|flour|flatbread|pancakes?)\b/.test(
      lower
    )
  ) {
    return "Bakery & Grains";
  }

  if (
    /\b(apples?|braeburn|pears?|bananas?|blueberr\w*|strawberr\w*|raspberr\w*|berr(?:y|ies)|grapes?|avocados?|spinach|broccoli|tenderstem|courgettes?|aubergines?|eggplants?|butternut squash|squash|green beans|pak choi|leeks?|peppers?|spring onions?|onions?|garlic|cherry tomato(?:es)?|tomato(?:es)?|mushrooms?|peas|carrots?|cucumbers?|celery|lettuce|rocket|salad|sweet potato(?:es)?|potato(?:es)?|lemons?|limes?|coriander|parsley|basil|mint)\b/.test(
      lower
    )
  ) {
    return "Fresh Produce";
  }

  return "Other";
}
function formatConsolidatedItemText(qty: number, unitFamily: UnitFamily, displayName: string): string {
  const formattedName = pluraliseDisplayName(displayName, qty, unitFamily);

  switch (unitFamily) {
    case "g":
      return qty >= 1000 ? `${formatNumber(qty / 1000)}kg ${formattedName}` : `${formatNumber(qty)}g ${formattedName}`;
    case "ml":
      return qty >= 1000 ? `${formatNumber(qty / 1000)}L ${formattedName}` : `${formatNumber(qty)}ml ${formattedName}`;
    case "tbsp":
    case "tsp":
      return `${formatNumber(qty)} ${unitFamily} ${formattedName}`;
    case "tin":
    case "pack":
    case "slice":
    case "clove":
    case "scoop":
    case "handful":
      return `${formatNumber(qty)} ${qty === 1 ? unitFamily : `${unitFamily}s`} ${formattedName}`;
    case "bunch":
      return `${formatNumber(qty)} ${qty === 1 ? "bunch" : "bunches"} ${formattedName}`;
    case "count":
      return `${formatNumber(qty)} ${formattedName}`;
    case "unitless":
    default:
      return qty > 1 ? `${displayName} (x${formatNumber(qty)})` : displayName;
  }
}

export function consolidateShoppingList(
  rawIngredients: string[],
  prevCheckedKeys: Set<string> = new Set()
): ChecklistSection[] {
  const grouped = new Map<
    string,
    { qty: number; unitFamily: UnitFamily; canonicalName: string; displayName: string; itemKey: string }
  >();

  for (const raw of rawIngredients) {
    const parsed = parseIngredientString(raw);
    if (!parsed || !parsed.canonicalName) continue;

    const existing = grouped.get(parsed.itemKey);
    if (existing) {
      if (parsed.unitFamily === "unitless") {
        existing.qty = Math.max(existing.qty, parsed.qty);
      } else {
        existing.qty += parsed.qty;
      }
      if (parsed.displayName.length < existing.displayName.length) {
        existing.displayName = parsed.displayName;
      }
    } else {
      grouped.set(parsed.itemKey, {
        qty: parsed.qty,
        unitFamily: parsed.unitFamily,
        canonicalName: parsed.canonicalName,
        displayName: parsed.displayName,
        itemKey: parsed.itemKey,
      });
    }
  }

  // Second pass: if a canonical ingredient appears under both 'ml' and 'tsp'/'tbsp', merge into 'ml'
  const mlCanonicalNames = new Set<string>();
  for (const entry of grouped.values()) {
    if (entry.unitFamily === "ml") {
      mlCanonicalNames.add(entry.canonicalName);
    }
  }
  for (const [key, entry] of Array.from(grouped.entries())) {
    if ((entry.unitFamily === "tsp" || entry.unitFamily === "tbsp") && mlCanonicalNames.has(entry.canonicalName)) {
      const mlKey = `${entry.canonicalName}|ml`;
      const mlTarget = grouped.get(mlKey);
      if (mlTarget) {
        const convertedMl = entry.qty * (entry.unitFamily === "tbsp" ? 15 : 5);
        mlTarget.qty = Math.round(mlTarget.qty + convertedMl);
        grouped.delete(key);
      }
    }
  }

  const aisleBuckets = new Map<UkSupermarketAisle, ChecklistItem[]>();
  for (const aisle of UK_SUPERMARKET_AISLES) aisleBuckets.set(aisle, []);

  for (const entry of grouped.values()) {
    const finalQty = entry.unitFamily === "ml" ? Math.round(entry.qty) : entry.qty;
    const text = formatConsolidatedItemText(finalQty, entry.unitFamily, entry.displayName);
    const aisle = classifyUkSupermarketAisle(text);
    aisleBuckets.get(aisle)!.push({
      id: entry.itemKey,
      itemKey: entry.itemKey,
      text,
      checked: prevCheckedKeys.has(entry.itemKey),
    });
  }

  const sections: ChecklistSection[] = [];
  for (const aisle of UK_SUPERMARKET_AISLES) {
    const items = aisleBuckets.get(aisle) || [];
    if (items.length > 0) {
      items.sort((a, b) => a.text.localeCompare(b.text, "en-GB"));
      sections.push({ aisle, data: items });
    }
  }

  return sections;
}
