import { parseMoney } from "@/lib/pricing";

import {
  isLedgerAmount,
  type ContactLedgerRepository,
} from "./contact-ledger-repository";

// T-CON-4: the "Opening balance" form → ContactLedgerRepository. Kept out of
// the Server Action file so it can be tested with the in-memory fake; the
// form in the browser uses readOpeningForm too, for instant messages.
//
// The amount is always typed without a sign. "Who owes who" gives it: plus
// = they owe us, minus = we owe them.

export const openingDirections = ["theyOwe", "weOwe"] as const;
export type OpeningDirection = (typeof openingDirections)[number];

type Errors = Record<string, string>; // field -> key under Contacts.errors

export function readOpeningForm(
  formData: FormData,
  decimals: number,
):
  | { ok: true; amount: number; seen: number | null }
  | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const typed = String(formData.get("amount") ?? "").trim();
  const amount = parseMoney(typed, decimals);
  // parseMoney reads an empty box as 0; here 0 must be typed on purpose.
  if (typed === "") errors.amount = "openingRequired";
  else if (amount === null || !isLedgerAmount(amount))
    errors.amount = "openingInvalid";

  const direction = formData.get("direction");
  const known = direction === "theyOwe" || direction === "weOwe";
  // Nothing owed needs no direction.
  if (!known && (errors.amount || amount !== 0))
    errors.direction = "directionRequired";

  if (amount === null || errors.amount || errors.direction)
    return { ok: false, errors };
  // Hidden: the opening balance this page showed, in piastres ("" = never
  // set), so an old page can't undo someone else's fix.
  const before = String(formData.get("before") ?? "");
  return {
    ok: true,
    seen: /^-?\d+$/.test(before) ? Number(before) : null,
    amount: direction === "weOwe" && amount !== 0 ? -amount : amount,
  };
}

/** Read the form and save. "form" is an error for the whole form. */
export async function saveOpening(
  repo: ContactLedgerRepository,
  shopId: string,
  contactId: string,
  formData: FormData,
  decimals: number,
): Promise<{ ok: true } | { ok: false; errors: Errors }> {
  const read = readOpeningForm(formData, decimals);
  if (!read.ok) return read;
  const result = await repo.setOpening(
    shopId,
    contactId,
    read.amount,
    read.seen,
  );
  if (result.ok) return result;
  return {
    ok: false,
    errors:
      result.error === "invalidAmount"
        ? { amount: "openingInvalid" }
        : { form: result.error },
  };
}
