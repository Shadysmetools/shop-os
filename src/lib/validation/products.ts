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
  // T-PUR-1: fills a purchase order from the low-stock list.
  defaultSupplierId: z.preprocess(
    (value) => (value === "" || value === undefined ? null : value),
    z.uuid({ error: "supplierInvalid" }).nullable(),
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

// T-INV-2: the products list's URL (?q=&category=&page=). Anyone can type
// anything there, so nothing here fails: a bad value just falls back.
// Control characters (a NUL makes Postgres refuse the text) and invisible
// zero-width spaces: nobody means to type them, so they're removed.
const invisible = /[\u0000-\u001f\u007f\u200b\u2060\ufeff]/g;
export const withoutInvisible = (text: string) => text.replace(invisible, "");

export const firstValue = (value: unknown) =>
  Array.isArray(value) ? value[0] : value;

// ?page=: 1 when missing or not a page number.
export const pageParam = z.preprocess((value) => {
  const text = firstValue(value);
  return typeof text === "string" && /^\d+$/.test(text) ? Number(text) : 1;
}, z.int().min(1).max(100_000).catch(1));

// ?q=: the search box, at most 100 characters.
export const searchParam = z.preprocess(
  firstValue,
  z
    .string()
    .catch("")
    .transform((q) => withoutInvisible(q).trim().slice(0, 100)),
);

export const PRODUCT_PAGE_SIZE = 25;

export const productSearchSchema = z.object({
  q: searchParam,
  category: z.preprocess(firstValue, z.uuid().nullable().catch(null)),
  page: pageParam,
});

// T-INV-2: the "Add category" form. Same rules as the database (trimmed,
// 1 to 100 characters). Messages are keys under Products.errors.
export const categoryNameSchema = z.object({
  name: z
    .string()
    .transform((name) => withoutInvisible(name).trim())
    .pipe(
      z
        .string()
        .min(1, { error: "categoryNameRequired" })
        .max(100, { error: "categoryNameTooLong" }),
    ),
});
