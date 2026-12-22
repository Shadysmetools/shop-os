import { z } from "zod";

import { MAX_PURCHASE_LINES } from "./purchase-form";
import type { ReceiptInput } from "./purchase-repository";

// T-PUR-2: the "Receive goods" form. Used in the browser and again in the
// Server Action; the database function receive_purchase_order is the real
// check. Errors are keys under Purchases.errors in messages/*.json.

const schema = z.object({
  id: z.uuid({ error: "notFound" }),
  poId: z.uuid({ error: "notFound" }),
  lines: z
    .array(
      z.object({
        productId: z.uuid(),
        qty: z.number().positive(),
        unitCost: z.int().min(0),
      }),
      { error: "invalidLines" },
    )
    .min(1, { error: "nothingReceived" })
    .max(MAX_PURCHASE_LINES, { error: "invalidLines" }),
  note: z
    .string()
    .transform((note) => note.trim())
    .pipe(z.string().max(200, { error: "noteTooLong" }))
    .transform((note) => note || null),
});

export function readReceipt(
  formData: FormData,
): { ok: true; input: ReceiptInput } | { ok: false; error: string } {
  let lines: unknown;
  try {
    lines = JSON.parse(String(formData.get("lines") ?? ""));
  } catch {
    return { ok: false, error: "invalidLines" };
  }
  const parsed = schema.safeParse({
    id: formData.get("id"),
    poId: formData.get("poId"),
    lines,
    note: String(formData.get("note") ?? ""),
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

/** The lines that get more than is left on the order, and what was left.
 * Those need a yes and a note (the ticket; the database checks the note). */
export function overReceived(
  ordered: { productId: string; qty: number; qtyReceived: number }[],
  receiving: { productId: string; qty: number }[],
): { productId: string; left: number }[] {
  return receiving.flatMap(({ productId, qty }) => {
    const line = ordered.find((o) => o.productId === productId);
    if (!line) return [];
    const left = Math.max(
      0,
      Math.round((line.qty - line.qtyReceived) * 1000) / 1000,
    );
    return qty > left + 1e-9 ? [{ productId, left }] : [];
  });
}
