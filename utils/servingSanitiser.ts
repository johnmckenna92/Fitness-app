const ALLOWED_UK_SERVING_WORDS = new Set([
  "bar", "bars",
  "slice", "slices",
  "pot", "pots",
  "pack", "packs",
  "packet", "packets",
  "pouch", "pouches",
  "sachet", "sachets",
  "bag", "bags",
  "bottle", "bottles",
  "can", "cans",
  "tin", "tins",
  "scoop", "scoops",
  "biscuit", "biscuits",
  "piece", "pieces",
  "egg", "eggs",
  "wrap", "wraps",
  "roll", "rolls",
  "bun", "buns",
  "burger", "burgers",
  "fillet", "fillets",
  "rasher", "rashers",
  "sausage", "sausages",
  "tablet", "tablets",
  "capsule", "capsules",
  "cup", "cups",
  "glass", "glasses",
  "bowl", "bowls",
  "handful", "handfuls",
  "tbsp",
  "tsp",
  "serving", "servings",
  "portion", "portions",
  "small",
  "medium",
  "large",
  "half",
  "whole",
  "g",
  "kg",
  "ml",
  "l",
  "litre", "litres",
  "oz",
  "fl",
  "per",
  "of",
  "approx",
  "about",
  "each",
]);

function formatCleanAmount(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Normalises foreign/unrecognised serving-size labels (e.g. "1 szelet (51 g)")
 * to clean UK English ("1 serving (51g)" or "1 serving") while preserving valid UK units.
 */
export function sanitiseUkServingLabel(
  raw: string | null | undefined,
  amount?: number | string | null,
  unit?: string | null
): string {
  const trimmed = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";

  const parsedFallback = trimmed.match(/(\d+(?:[.,]\d+)?)\s*(ml|g)\b/i);
  const numericAmount = Number(amount);
  const resolvedAmount =
    Number.isFinite(numericAmount) && numericAmount > 0
      ? numericAmount
      : parsedFallback
        ? Number(parsedFallback[1].replace(",", "."))
        : 0;

  const resolvedUnit =
    unit === "ml" || unit === "g"
      ? unit
      : parsedFallback && parsedFallback[2].toLowerCase() === "ml"
        ? "ml"
        : "g";

  const fallbackLabel =
    Number.isFinite(resolvedAmount) && resolvedAmount > 0
      ? `1 serving (${formatCleanAmount(resolvedAmount)}${resolvedUnit})`
      : "1 serving";

  if (!trimmed) {
    return fallbackLabel;
  }

  // Any non-ASCII letter (accents/foreign scripts) triggers normalisation
  if (/[^\x00-\x7F]/.test(trimmed)) {
    return fallbackLabel;
  }

  const words = trimmed.match(/[a-zA-Z]+/g) ?? [];
  if (words.length === 0) {
    return trimmed.replace(/(\d+(?:\.\d+)?)\s+(g|ml)\b/gi, "$1$2");
  }

  const allAllowed = words.every((w) => ALLOWED_UK_SERVING_WORDS.has(w.toLowerCase()));
  if (!allAllowed) {
    return fallbackLabel;
  }
  return trimmed.replace(/(\d+(?:\.\d+)?)\s+(g|ml)\b/gi, "$1$2");
}
