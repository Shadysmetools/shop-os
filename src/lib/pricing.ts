// The ONLY place for money math (CLAUDE.md rule 4). Money is an integer in
// minor units: piastres for EGP (12.50 EGP = 1250). Showing money is
// formatMoney's job (format-money.ts); this file turns what people type into
// minor units and computes from them.

import { toWesternDigits } from "@/lib/digits";

/** How many decimals a currency has: 2 for EGP, 3 for KWD, BHD, OMR, JOD. */
export function moneyDecimals(currency: string): number {
  return (
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

/**
 * What the owner typed in a price box → minor units, or null if it isn't a
 * price. "12.50", "12,50" and "١٢٫٥٠" are all 1250. Empty means 0. Never
 * negative, and no more decimals than the currency has.
 */
export function parseMoney(text: string, decimals = 2): number | null {
  const digits = toWesternDigits(text.trim());
  // "1,000" is a thousands separator, not 1.000: refuse it rather than
  // guess. A comma counts as the decimal mark only before 1 or 2 digits.
  if (/,\d{3}/.test(digits)) return null;
  const western = digits.replace(",", ".");
  if (western === "") return 0;

  const match = new RegExp(`^(\\d*)(?:\\.(\\d{0,${decimals}}))?$`).exec(
    western,
  );
  if (!match || (match[1] === "" && !match[2])) return null;

  // Join the digits as text, so 0.1 + 0.2 style float errors can't happen.
  const minor = Number(match[1] + (match[2] ?? "").padEnd(decimals, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Minor units → the text to put back in a price box: 1250 → "12.50". */
export function toMoneyInput(minor: number, decimals = 2): string {
  if (!Number.isSafeInteger(minor) || minor < 0)
    throw new RangeError(`Not an amount of minor units: ${minor}`);
  const text = String(minor).padStart(decimals + 1, "0");
  return `${text.slice(0, -decimals)}.${text.slice(-decimals)}`;
}

/** Profit as a share of the sale price, in %, 1 decimal. Null if no price. */
export function marginPercent(cost: number, price: number): number | null {
  if (price === 0) return null;
  return Math.round(((price - cost) / price) * 1000) / 10;
}

/** Selling below cost: the form warns, but still lets the owner save. */
export function isBelowCost(cost: number, price: number): boolean {
  return price < cost;
}

/**
 * CON-6: how far a sale on credit would take a customer over their limit;
 * 0 = fine. The balance is what they owe now (below 0: we owe them). No
 * limit set (null) is always fine; a limit of 0 means no credit at all.
 * Already over the limit, the answer is above 0 even for a sale of 0: for a
 * sale paid in full, don't ask.
 */
export function overCreditLimitBy(
  balance: number,
  saleOnCredit: number,
  limit: number | null,
): number {
  if (limit === null) return 0;
  return Math.max(0, balance + saleOnCredit - limit);
}

/**
 * A sales line: quantity × price, rounded to whole piastres (half goes up).
 * Quantities have at most 3 decimals (kg, liter), so count in thousandths:
 * whole numbers only, no float errors. The database computes the same when it
 * saves (it can't trust a number from the browser); a database test checks
 * that they agree.
 */
export function lineTotal(qty: number, unitPrice: number): number {
  const thousandths = BigInt(Math.round(qty * 1000)) * BigInt(unitPrice);
  return Number((thousandths + BigInt(500)) / BigInt(1000));
}

/** T-SAL-4: what was paid for an invoice and not given back. */
export function amountPaid(
  payments: { direction: "in" | "out"; amount: number }[],
): number {
  return payments.reduce(
    (sum, p) => sum + (p.direction === "in" ? p.amount : -p.amount),
    0,
  );
}

/** A document: the sum of its rounded lines (PRD 04, "Rounding"). */
export function documentTotal(
  lines: { qty: number; unitPrice: number }[],
): number {
  return lines.reduce((sum, l) => sum + lineTotal(l.qty, l.unitPrice), 0);
}
