export type DisplayServingUnit = "serving" | "ml" | "g";

export interface ServingUnitLike {
  serving_size?: number | null;
  serving_unit?: string | null;
  barcode?: string | null;
}

export function resolveDisplayServingUnit(item: ServingUnitLike | null | undefined): DisplayServingUnit {
  if (!item) return "g";
  if (item.serving_unit === "serving") return "serving";
  if (item.serving_unit === "ml") return "ml";
  const size = Number(item.serving_size);
  if (Number.isFinite(size) && size > 0 && size <= 10 && !item.barcode) {
    return "serving";
  }
  return "g";
}

export function formatLoggedPortion(item: ServingUnitLike | null | undefined): string {
  const unit = resolveDisplayServingUnit(item);
  const rawSize = Number(item?.serving_size);
  if (unit === "serving") {
    const qty = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 1;
    const formattedQty = Number.isInteger(qty) ? String(qty) : String(Math.round(qty * 100) / 100);
    return `${formattedQty} ${qty === 1 ? "serving" : "servings"}`;
  }
  const amount = Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : 100;
  return unit === "ml" ? `${amount}ml` : `${amount}g`;
}
