import { z } from "zod";

import { parseQuantity } from "@/lib/products/product-form";
import type { Unit } from "@/lib/products/product-repository";

import {
  MAX_SALES_LINES,
  MAX_SALES_QTY,
  type QuotationInput,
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

const quotationSchema = z.object({
  contactId: z.uuid({ error: "contactRequired" }),
  lines: z
    .array(z.object({ productId: z.uuid(), qty: z.number() }), {
      error: "invalidLines",
    })
    .min(1, { error: "linesRequired" })
    .max(MAX_SALES_LINES, { error: "tooManyLines" }),
  id: z.uuid({ error: "notFound" }),
});
const formErrors = [
  "contactRequired",
  "linesRequired",
  "tooManyLines",
  "notFound",
];

/** What the form sends: the lines as JSON, and never a price. */
export function readQuotation(
  formData: FormData,
): { ok: true; input: QuotationInput } | { ok: false; error: string } {
  let lines: unknown;
  try {
    lines = JSON.parse(String(formData.get("lines")));
  } catch {
    return { ok: false, error: "invalidLines" };
  }
  const parsed = quotationSchema.safeParse({
    id: formData.get("id"),
    contactId: formData.get("contactId"),
    lines,
  });
  if (parsed.success) return { ok: true, input: parsed.data };
  const { message } = parsed.error.issues[0];
  return {
    ok: false,
    error: formErrors.includes(message) ? message : "invalidLines",
  };
}
