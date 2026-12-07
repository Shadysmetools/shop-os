import { z } from "zod";

import { units } from "@/lib/products/product-repository";

// T-INV-1: the product rules, the same as the database's checks (migration
// create_products), so the user gets a clear message instead of a database
// error. Each message is a key under Products.errors in messages/*.json.

// Optional text: trimmed (barcode scanners add a space or Enter), and an
// empty value is saved as "none" (null).
const optionalText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, { error: tooLong })
    .nullable()
    .optional()
    .transform((value) => value || null);

// Piastres: whole numbers only, never negative (12.50 EGP = 1250).
const piastres = z
  .int({ error: "priceInvalid" })
  .min(0, { error: "priceInvalid" })
  .default(0);

const productFields = z.object({
  nameAr: optionalText(200, "nameTooLong"),
  nameEn: optionalText(200, "nameTooLong"),
  sku: optionalText(50, "skuTooLong"),
  barcode: optionalText(50, "barcodeTooLong"),
  categoryId: z.preprocess(
    (value) => (value === "" || value === undefined ? null : value),
    z.uuid({ error: "categoryInvalid" }).nullable(),
  ),
  unit: z.enum(units, { error: "unitInvalid" }).default("piece"),
  costPrice: piastres,
  salePrice: piastres,
  // Can be decimal (2.5 kg), at most 3 decimals: the database keeps 3
  // (numeric(12, 3)) and would round anything finer.
  minStock: z
    .number({ error: "minStockInvalid" })
    .min(0, { error: "minStockInvalid" })
    .max(999_999_999, { error: "minStockInvalid" })
    .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, {
      error: "minStockInvalid",
    })
    .default(0),
});

export const productInputSchema = productFields.refine(
  (p) => p.nameAr !== null || p.nameEn !== null,
  { error: "nameRequired", path: ["nameAr"] },
);
