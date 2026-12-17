export type SupplierMaterialPrice = {
  id: string;
  supplier: string;
  sku: string;
  unit: string;
  price: string;
  effectiveOn: string;
  validThrough: string | null;
  source: string;
  status: "current" | "stale" | "scheduled";
};

export function materialPriceUnit(value: string) {
  const unit = value.trim().toLowerCase().replace(/\s+/g, " ");
  switch (unit) {
    case "bf":
    case "board foot":
    case "board feet":
      return "board ft";
    case "sq ft":
    case "square foot":
    case "square feet":
      return "square ft";
    case "lin ft":
    case "linear foot":
    case "linear feet":
      return "linear ft";
    case "ea":
      return "each";
    default:
      return unit;
  }
}
