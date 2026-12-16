import type { getTranslations } from "next-intl/server";

import { leftToPay } from "@/lib/pricing";

import type { SalesDocument } from "./sales-repository";

export type SalesTranslator = Awaited<
  ReturnType<typeof getTranslations<"Sales">>
>;
export type PaymentRow = { key: string; label: string; amount: number };

/** Under the total of a receipt and of the invoice PDF: what came back, how it
 * was paid, the change, what stayed on the customer's account. */
export function paymentRows(
  sale: SalesDocument,
  t: SalesTranslator,
): PaymentRow[] {
  const rows = sale.payments.flatMap(
    ({ id, direction, method, amount, received }): PaymentRow[] => {
      const name = t(`pay.methods.${method}`);
      if (direction === "out")
        return [
          {
            key: id,
            label: t("pay.givenBack", { method: name }),
            amount: -amount,
          },
        ];
      const paid = { key: id, label: name, amount: received ?? amount };
      if (!received) return [paid];
      return [
        paid,
        {
          key: `${id}-change`,
          label: t("pay.changeLabel"),
          amount: received - amount,
        },
      ];
    },
  );
  // T-SAL-6: what came back, and what of it stayed on their account.
  const returned = sale.returns.reduce((sum, r) => sum + r.amount, 0);
  const kept = sale.returns
    .filter((r) => !r.refundMethod)
    .reduce((sum, r) => sum + r.refund, 0);
  const left = leftToPay(sale);
  if (returned > 0)
    rows.unshift({
      key: "returned",
      label: t("pay.returnedLabel"),
      amount: -returned,
    });
  if (kept > 0)
    rows.push({ key: "kept", label: t("returns.kept"), amount: kept });
  if (left > 0)
    rows.push({ key: "left", label: t("pay.methods.account"), amount: left });
  return rows;
}
