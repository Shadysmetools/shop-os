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
 * A sales line: quantity × price, less its discount in % (at most 2
 * decimals), rounded once to whole piastres (half goes up).
 * Quantities have at most 3 decimals (kg, liter), so count in thousandths:
 * whole numbers only, no float errors. The database computes the same when it
 * saves (it can't trust a number from the browser); a database test checks
 * that they agree.
 */
export function lineTotal(
  qty: number,
  unitPrice: number,
  discountPct = 0,
): number {
  const thousandths = BigInt(Math.round(qty * 1000)) * BigInt(unitPrice);
  const exact = thousandths * BigInt(shareLeft(discountPct));
  return Number((exact + BigInt(5_000_000)) / BigInt(10_000_000));
}

/** What is left after a discount, in hundredths of a %: 12.5 → 8750. */
const shareLeft = (discountPct: number) =>
  10_000 - Math.round(discountPct * 100);

/**
 * T-SAL-5: the line that loses the most, in %, with the discount on the whole
 * sale in it: 10% off a line and 10% off the sale is 19%. This is what counts
 * for "over 20%" (discount-policy.ts). Per line, because a free phone case in
 * a big sale is a 100% discount too.
 */
export function biggestDiscount(
  lines: { discountPct?: number }[],
  saleDiscountPct = 0,
): number {
  // Whole numbers until the end, so 20% is exactly 20.
  const left = lines.map(
    (l) => shareLeft(l.discountPct ?? 0) * shareLeft(saleDiscountPct),
  );
  return (100_000_000 - Math.min(100_000_000, ...left)) / 1_000_000;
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

/** a / b in whole numbers, half goes up. */
const divide = (a: bigint, b: bigint) => (BigInt(2) * a + b) / (BigInt(2) * b);

/**
 * T-SAL-6: what the returned part of an invoice is worth: its share of the
 * total, so every discount is in it. Give it EVERYTHING that came back until
 * now; one return is the difference between two answers. That way the pieces
 * always add up to the total, also when it doesn't divide. The database
 * (private.returned_value) does the same math: change both together.
 */
export function returnedValue(
  lines: { qty: number; lineTotal: number; returned: number }[],
  total: number,
): number {
  const thousandths = (qty: number) => BigInt(Math.round(qty * 1000));
  let all = BigInt(0);
  let back = BigInt(0);
  for (const { qty, lineTotal, returned } of lines) {
    all += BigInt(lineTotal);
    back += divide(BigInt(lineTotal) * thousandths(returned), thousandths(qty));
  }
  return all ? Number(divide(BigInt(total) * back, all)) : 0;
}

/**
 * T-SAL-6: a return first takes off what is still owed for the invoice. Only
 * the rest was paid: that is given back, or stays on their account.
 */
export function refundDue(sale: {
  total: number;
  returnedBefore: number; // what earlier returns took off
  paid: number; // amountPaid()
  amount: number; // what this return is worth
}): number {
  const left = sale.total - sale.returnedBefore - sale.paid;
  return Math.max(0, Math.min(sale.amount, sale.amount - left));
}

/** What a posted invoice still needs: less its payments and its returns. */
export function leftToPay(sale: {
  total: number;
  payments: { direction: "in" | "out"; amount: number }[];
  returns: { amount: number }[];
}): number {
  const returned = sale.returns.reduce((sum, r) => sum + r.amount, 0);
  return Math.max(0, sale.total - returned - amountPaid(sale.payments));
}

/** A document: the sum of its rounded lines (PRD 04, "Rounding"), less the
 * discount on the whole sale. */
export function documentTotal(
  lines: { qty: number; unitPrice: number; discountPct?: number }[],
  discountPct = 0,
): number {
  const sum = lines.reduce(
    (sum, l) => sum + lineTotal(l.qty, l.unitPrice, l.discountPct),
    0,
  );
  return lineTotal(1, sum, discountPct);
}

/**
 * T-REP-2: the average sale (PRD 06: sales / invoices), to the piastre.
 * No invoices: none.
 */
export function averageTicket(sales: number, invoices: number): number | null {
  return invoices > 0 ? Math.round(sales / invoices) : null;
}

/**
 * T-REP-2: today against yesterday, in whole percent (+20, -50). Nothing
 * sold yesterday: none, because "+∞%" tells the owner nothing.
 */
export function percentChange(now: number, before: number): number | null {
  return before > 0 ? Math.round(((now - before) * 100) / before) : null;
}

/** T-REP-2: amounts added up (piastres), e.g. the 7-day total. None: 0. */
export function sumMoney(amounts: number[]): number {
  return amounts.reduce((sum, amount) => sum + amount, 0);
}

/**
 * T-REP-4: an amount as a plain number for a spreadsheet ("600.00",
 * "-133.33"): no currency or thousands sign, so Excel can add it up.
 */
export function plainMoney(minor: number, decimals = 2): string {
  const sign = minor < 0 ? "-" : "";
  if (decimals === 0) return `${minor}`;
  const text = String(Math.abs(minor)).padStart(decimals + 1, "0");
  return `${sign}${text.slice(0, -decimals)}.${text.slice(-decimals)}`;
}
