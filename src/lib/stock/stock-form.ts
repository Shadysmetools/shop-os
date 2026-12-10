import { parseQuantity } from "@/lib/products/product-form";
import { fieldErrors } from "@/lib/validation/auth";
import {
  reasonsForDirection,
  stockFormSchema,
  type StockFormReason,
} from "@/lib/validation/stock";

import type {
  StockChange,
  StockError,
  StockRepository,
} from "./stock-repository";

// T-INV-3: the "Adjust stock" form → StockRepository. Kept out of the
// Server Action file so it can be tested with the in-memory fake, and used
// in the browser too (the form checks itself before sending).
//
// The person always types a positive number. The reason gives the sign:
// opening adds, damaged and lost take out, a stock count goes either way
// (they pick "add" or "remove").

export type StockFormResult =
  | { ok: true; change: StockChange }
  | { ok: false; errors: Record<string, string> };

export function readStockForm(formData: FormData): StockFormResult {
  const text = (key: string) => String(formData.get(key) ?? "");
  const parsed = stockFormSchema.safeParse({
    reason: text("reason"),
    direction: text("direction") || undefined,
    // Arabic digits and a decimal comma are fine; "" and "-5" are not.
    qty: parseQuantity(text("qty")) ?? Number.NaN,
    note: text("note"),
  });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed) };

  const { reason, direction, qty, note } = parsed.data;
  if (reason === "opening")
    return { ok: true, change: { type: "opening", qty, note } };
  const sign = reason === "count" && direction === "add" ? 1 : -1;
  return {
    ok: true,
    change: { type: "adjustment", reason, qty: sign * qty, note },
  };
}

/** The reason chips to show for a direction. Opening stock only while the
 *  product has no stock lines yet. */
export function reasonsFor(
  direction: "add" | "remove",
  hasMovements: boolean,
): StockFormReason[] {
  return reasonsForDirection[direction].filter(
    (reason) => reason !== "opening" || !hasMovements,
  );
}

// Which form field shows each problem the ledger reports.
const fieldOf: Record<StockError, string> = {
  notFound: "form",
  invalidQty: "qty",
  noteTooLong: "note",
  belowZero: "qty",
  wholeUnitsOnly: "qty",
  openingExists: "reason",
  reasonRequired: "reason",
};
// The ledger's name for a problem → the message key (Stock.errors).
const keyOf: Partial<Record<StockError, string>> = { invalidQty: "qtyInvalid" };

/** Read the form and save the change. Errors come back per field. */
export async function changeStock(
  repo: StockRepository,
  productId: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
  const form = readStockForm(formData);
  if (!form.ok) return form;
  const result = await repo.change(productId, form.change);
  if (result.ok) return result;
  return {
    ok: false,
    errors: { [fieldOf[result.error]]: keyOf[result.error] ?? result.error },
  };
}
