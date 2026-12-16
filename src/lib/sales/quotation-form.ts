import { z } from "zod";

import { parseQuantity } from "@/lib/products/product-form";
import type { Unit } from "@/lib/products/product-repository";

import { returnReasons } from "./return-reasons";
import {
  MAX_SALES_LINES,
  MAX_SALES_QTY,
  MAX_SALES_TOTAL,
  paymentMethods,
  type InvoicePayment,
  type QuickSaleInput,
  type QuotationInput,
  type ReturnInput,
} from "./sales-repository";

// T-SAL-1: the quotation form. Used in the browser and again in the Server
// Action; the database function save_quotation is the real check. Errors are
// keys under Sales.errors in messages/*.json.

/** A quantity as typed. Arabic digits are fine; a piece can't be 1.5. */
export function readQty(
  text: string,
  unit: Unit,
): { ok: true; qty: number } | { ok: false; error: string } {
  const qty = parseQuantity(text);
  if (
    qty === null ||
    qty <= 0 ||
    qty > MAX_SALES_QTY ||
    Number(qty.toFixed(3)) !== qty // at most 3 decimals (2.125 kg)
  )
    return { ok: false, error: "qtyInvalid" };
  if ((unit === "piece" || unit === "box") && !Number.isInteger(qty))
    return { ok: false, error: "wholeUnits" };
  return { ok: true, qty };
}

/** T-SAL-5: a discount in % as typed: "25", "12.5", "٢٥٪". Empty is none. */
export function readDiscount(
  text: string,
): { ok: true; pct: number } | { ok: false; error: string } {
  const pct = parseQuantity(text.trim().replace(/(?<=\S)\s*[%٪]$/, ""));
  if (pct === null || pct > 100 || Number(pct.toFixed(2)) !== pct)
    return { ok: false, error: "invalidDiscount" };
  return { ok: true, pct };
}

// The database checks the 2 decimals, and who may give it.
const discountSchema = z
  .number({ error: "invalidDiscount" })
  .min(0, { error: "invalidDiscount" })
  .max(100, { error: "invalidDiscount" })
  .optional();
const linesSchema = z
  .array(
    z.object({
      productId: z.uuid(),
      qty: z.number(),
      discountPct: discountSchema,
    }),
    { error: "invalidLines" },
  )
  .min(1, { error: "linesRequired" })
  .max(MAX_SALES_LINES, { error: "tooManyLines" });
const quotationSchema = z.object({
  contactId: z.uuid({ error: "contactRequired" }),
  lines: linesSchema,
  discountPct: discountSchema,
  id: z.uuid({ error: "notFound" }),
});
// T-SAL-4. Cash may be more than it pays (change); the database checks it.
const amountSchema = z
  .int({ error: "invalidPayment" })
  .min(1, { error: "invalidPayment" })
  .max(MAX_SALES_TOTAL, { error: "invalidPayment" });
const paymentSchema = z.object({
  method: z.enum(paymentMethods, { error: "invalidPayment" }),
  amount: amountSchema,
  received: amountSchema.optional(),
});
const quickSaleSchema = z.object({
  id: z.uuid({ error: "notFound" }),
  lines: linesSchema,
  discountPct: discountSchema,
  total: z.int().min(0),
  contactId: z.uuid({ error: "contactNotFound" }).nullish(),
  payments: z
    .array(paymentSchema, { error: "invalidPayment" })
    .max(paymentMethods.length, { error: "invalidPayment" })
    .optional(),
  overLimitOk: z.boolean().optional(),
});
const invoicePaymentSchema = paymentSchema.extend({
  id: z.uuid({ error: "notFound" }),
  invoiceId: z.uuid({ error: "notFound" }),
});
// T-SAL-6. The database checks how many, and the money.
const returnSchema = z.object({
  id: z.uuid({ error: "notFound" }),
  invoiceId: z.uuid({ error: "notFound" }),
  lines: z
    .array(z.object({ productId: z.uuid(), qty: z.number() }))
    .min(1, { error: "nothingBack" })
    .max(MAX_SALES_LINES),
  reason: z.enum(returnReasons, { error: "reasonRequired" }),
  refund: z.int().min(0).max(MAX_SALES_TOTAL),
  refundMethod: z.enum(paymentMethods).nullable(),
});
const formErrors = [
  "nothingBack",
  "reasonRequired",
  "contactRequired",
  "linesRequired",
  "tooManyLines",
  "notFound",
  "contactNotFound",
  "invalidPayment",
  "invalidDiscount",
];

type Read<T> = { ok: true; input: T } | { ok: false; error: string };

function read<T>(
  schema: z.ZodType<T>,
  value: unknown,
  other = "invalidLines",
): Read<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, input: parsed.data };
  const { message } = parsed.error.issues[0];
  return {
    ok: false,
    error: formErrors.includes(message) ? message : other,
  };
}

/** T-SAL-4: one payment for an invoice that isn't fully paid. */
export function readInvoicePayment(formData: FormData): Read<InvoicePayment> {
  let payment: unknown;
  try {
    payment = JSON.parse(String(formData.get("payment")));
  } catch {
    return { ok: false, error: "invalidPayment" };
  }
  return read(invoicePaymentSchema, payment, "invalidPayment");
}

/** T-SAL-6: what came back of an invoice. */
export function readReturn(formData: FormData): Read<ReturnInput> {
  let input: unknown;
  try {
    input = JSON.parse(String(formData.get("return")));
  } catch {
    return { ok: false, error: "invalidReturn" };
  }
  return read(returnSchema, input, "invalidReturn");
}

/** T-SAL-3: the cart and the total the customer was told, and no prices. */
export function readQuickSale(formData: FormData): Read<QuickSaleInput> {
  let sale: unknown;
  try {
    sale = JSON.parse(String(formData.get("sale")));
  } catch {
    return { ok: false, error: "invalidLines" };
  }
  return read(quickSaleSchema, sale);
}

/** What the form sends: the lines as JSON, and never a price. */
export function readQuotation(formData: FormData): Read<QuotationInput> {
  let lines: unknown;
  try {
    lines = JSON.parse(String(formData.get("lines")));
  } catch {
    return { ok: false, error: "invalidLines" };
  }
  return read(quotationSchema, {
    id: formData.get("id"),
    contactId: formData.get("contactId"),
    lines,
    discountPct: formData.has("discountPct")
      ? Number(formData.get("discountPct"))
      : undefined,
  });
}
