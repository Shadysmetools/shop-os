import { z } from "zod";

// T-INV-3: the "Adjust stock" form. Same limits as adjust_stock in the
// database (migration create_stock_movements), so the user gets a clear
// message first. Each message is a key under Stock.errors in messages/*.json.

/** What the person picks: opening stock, or why the stock is fixed. */
export const stockFormReasons = [
  "opening",
  "count",
  "damaged",
  "lost",
] as const;
export type StockFormReason = (typeof stockFormReasons)[number];

export const stockFormSchema = z
  .object({
    reason: z.enum(stockFormReasons, { error: "reasonRequired" }),
    // Only a stock count can go either way; see readStockForm.
    direction: z
      .enum(["add", "remove"], { error: "directionRequired" })
      .optional(),
    // Always typed as a positive number; the reason gives the sign.
    qty: z
      .number({ error: "qtyInvalid" })
      .positive({ error: "qtyInvalid" })
      .max(999_999_999, { error: "qtyInvalid" })
      // At most 3 decimals (2.125 kg), like numeric(12, 3).
      .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, {
        error: "qtyInvalid",
      }),
    note: z
      .string()
      .trim()
      .max(200, { error: "noteTooLong" })
      .transform((note) => note || null),
  })
  .refine((form) => form.reason !== "count" || form.direction !== undefined, {
    error: "directionRequired",
    path: ["direction"],
  })
  // T-UX-4: the form asks "add or remove" first, then offers the reasons
  // that fit. A reason that doesn't fit is refused here too (anyone can
  // send the form by hand). Without a direction (a page opened before
  // T-UX-4) the reason still gives it, as before.
  .refine(
    (form) =>
      form.direction === undefined ||
      reasonsForDirection[form.direction].includes(form.reason),
    { error: "reasonDirection", path: ["reason"] },
  );

/** Which reasons fit each direction (opening only adds, damaged and lost
 *  only take out, a stock count goes either way). */
export const reasonsForDirection: Record<
  "add" | "remove",
  readonly StockFormReason[]
> = {
  add: ["opening", "count"],
  remove: ["count", "damaged", "lost"],
};
