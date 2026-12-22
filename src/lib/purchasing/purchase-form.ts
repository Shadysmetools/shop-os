import { z } from "zod";

import { parseMoney } from "@/lib/pricing";

import type { PurchaseOrderInput } from "./purchase-repository";

// T-PUR-1: the purchase order form. Used in the browser and again in the
// Server Action; the database function save_purchase_order is the real
// check. Errors are keys under Purchases.errors in messages/*.json.
// Quantities are read like a sale's (readQty in sales/quotation-form.ts).

export const MAX_PURCHASE_LINES = 200;

/** A unit cost as typed, in pounds → piastres. Empty is a mistake here: a
 * purchase order is about what it costs. */
export function readCost(
  text: string,
  decimals: number,
): { ok: true; cost: number } | { ok: false; error: "costInvalid" } {
  const cost = text.trim() === "" ? null : parseMoney(text, decimals);
  return cost === null
    ? { ok: false, error: "costInvalid" }
    : { ok: true, cost };
}

const schema = z.object({
  id: z.uuid({ error: "notFound" }),
  supplierId: z.uuid({ error: "supplierRequired" }),
  expectedDate: z
    .union([z.literal(""), z.iso.date({ error: "invalidDate" })], {
      error: "invalidDate",
    })
    .transform((date) => date || null),
  lines: z
    .array(
      z.object({
        productId: z.uuid(),
        qty: z.number().positive(),
        unitCost: z.int().min(0),
      }),
      { error: "invalidLines" },
    )
    .min(1, { error: "linesRequired" })
    .max(MAX_PURCHASE_LINES, { error: "invalidLines" }),
});

export function readPurchaseOrder(
  formData: FormData,
): { ok: true; input: PurchaseOrderInput } | { ok: false; error: string } {
  let lines: unknown;
  try {
    lines = JSON.parse(String(formData.get("lines") ?? ""));
  } catch {
    return { ok: false, error: "invalidLines" };
  }
  const parsed = schema.safeParse({
    id: formData.get("id"),
    supplierId: formData.get("supplierId"),
    expectedDate: formData.get("expectedDate") ?? "",
    lines,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // A line's own fields say nothing useful to a person: the line is wrong.
    const error =
      issue.path[0] === "lines" && issue.path.length > 1
        ? "invalidLines"
        : issue.message;
    return { ok: false, error };
  }
  return { ok: true, input: parsed.data };
}
