import { amountPaid, refundDue, returnedValue } from "@/lib/pricing";

import type { SalesDocument } from "./sales-repository";

// T-SAL-6: returns (PRD 04, SAL-8; D2). What came back of an invoice, and
// what the next return is worth. Pure: the return form shows it, the fake
// uses it, and the database function return_sale checks the same.

/** The same list as the check on the sales_returns table. */
export const returnReasons = [
  "faulty",
  "wrong_item",
  "changed_mind",
  "other",
] as const;
export type ReturnReason = (typeof returnReasons)[number];

export type ReturnLine = { productId: string; qty: number };

type Sale = Pick<SalesDocument, "lines" | "returns" | "payments" | "total">;

/** How many of a product came back until now. */
export function returnedQty(
  { returns }: Pick<Sale, "returns">,
  productId: string,
): number {
  const sum = returns
    .flatMap((r) => r.lines)
    .filter((l) => l.productId === productId)
    .reduce((sum, l) => sum + l.qty, 0);
  return exact(sum);
}
/** Kilos have 3 decimals: 0.1 + 0.2 is 0.3, not 0.30000000000000004. */
const exact = (qty: number) => Math.round(qty * 1000) / 1000;

/** How many can still come back. */
export const returnable = (
  sale: Pick<Sale, "returns">,
  line: { productId: string; qty: number },
) => exact(line.qty - returnedQty(sale, line.productId));

/** What these items are worth, and how much of it the customer had paid: to
 * give back, or to leave on their account. The rest comes off what they
 * still owe for the invoice. */
export function planReturn(sale: Sale, lines: ReturnLine[]) {
  const returnedBefore = sale.returns.reduce((sum, r) => sum + r.amount, 0);
  const now = (productId: string) =>
    lines.find((l) => l.productId === productId)?.qty ?? 0;
  const worth = returnedValue(
    sale.lines.map(({ productId, qty, lineTotal }) => ({
      qty,
      lineTotal,
      returned: returnedQty(sale, productId) + now(productId),
    })),
    sale.total,
  );
  const amount = worth - returnedBefore;
  const paid = amountPaid(sale.payments);
  return {
    amount,
    refund: refundDue({ total: sale.total, returnedBefore, paid, amount }),
  };
}
