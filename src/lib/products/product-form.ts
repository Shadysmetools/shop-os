import { toWesternDigits } from "@/lib/digits";
import { parseMoney } from "@/lib/pricing";

import type { ProductService, ProductServiceResult } from "./product-service";

// T-INV-2: the add/edit product form → ProductService. Kept out of the
// Server Action file so it can be tested with the in-memory fake (the
// action only adds "who is logged in" and the redirect).
//
// Inputs are text. Prices are typed in pounds ("150.00") and become
// piastres here (parseMoney); everything else is checked by the service
// with the same zod rules as the database.

const textFields = [
  "nameAr",
  "nameEn",
  "sku",
  "barcode",
  "categoryId",
  "defaultSupplierId", // T-PUR-1
  "unit",
] as const;

/** "2.5", "2,5" or "٢٫٥" → 2.5; empty → 0; anything else → null. */
export function parseQuantity(text: string): number | null {
  const digits = toWesternDigits(text.trim());
  // Like prices: "1,500" is a thousands separator, not 1.5. Refuse it.
  if (/,\d{3}/.test(digits)) return null;
  const western = digits.replace(",", ".");
  if (western === "") return 0;
  return /^\d+(\.\d+)?$/.test(western) ? Number(western) : null;
}

export function readProductForm(formData: FormData, decimals: number) {
  const text = (key: string) => String(formData.get(key) ?? "");
  const input: Record<string, unknown> = Object.fromEntries(
    textFields.map((key) => [key, text(key)]),
  );
  const errors: Record<string, string> = {};

  for (const key of ["costPrice", "salePrice"]) {
    const piastres = parseMoney(text(key), decimals);
    if (piastres === null) errors[key] = "priceInvalid";
    else input[key] = piastres;
  }
  const minStock = parseQuantity(text("minStock"));
  if (minStock === null) errors.minStock = "minStockInvalid";
  else input.minStock = minStock;

  // T-UX-4: only the add form has it. Same rules as adjust_stock: 0 or
  // more, and whole numbers for pieces and boxes.
  let openingStock = 0;
  if (formData.has("openingStock")) {
    const opening = parseQuantity(text("openingStock"));
    // Same cap as min stock: the ledger is numeric(12, 3).
    if (opening === null || opening > 999_999_999)
      errors.openingStock = "openingInvalid";
    else if (
      (input.unit === "piece" || input.unit === "box") &&
      !Number.isInteger(opening)
    )
      errors.openingStock = "openingWholeUnits";
    else openingStock = opening;
  }

  return { input, errors, openingStock };
}

/**
 * Add (no id) or edit (id) a product from the form. Errors come back per
 * field as keys under Products.errors; "form" is for the whole form.
 */
export async function saveProduct(
  service: ProductService,
  shopId: string,
  formData: FormData,
  decimals: number,
  id?: string,
): Promise<ProductServiceResult> {
  const { input, errors, openingStock } = readProductForm(formData, decimals);
  // Editing never changes stock (that's "Adjust stock"): ignore it there.
  if (id) delete errors.openingStock;
  if (Object.keys(errors).length) return { ok: false, errors };
  return id
    ? service.edit(shopId, id, input)
    : service.add(shopId, input, openingStock);
}
