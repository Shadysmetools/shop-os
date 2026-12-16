import { getTranslations } from "next-intl/server";

import { cardClass, Chip, Section } from "@/components/app/page-layout";
import { TakePayment } from "@/components/sales/take-payment";
import { formatMoney } from "@/lib/format-money";
import { formatDateTime } from "@/lib/format-stock";
import { amountPaid, leftToPay } from "@/lib/pricing";
import { returnedAll } from "@/lib/sales/returns";
import type { SalesDocument } from "@/lib/sales/sales-repository";
import { cn } from "@/lib/utils";

// What was paid for an invoice, what is left, and the next payment (T-SAL-4).
// "Paid" is never saved: it's the sum of the payments.
export async function SalePayments({
  sale,
  shopId,
  currency,
  locale,
}: {
  sale: SalesDocument;
  shopId: string;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Sales.pay");
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const paid = amountPaid(sale.payments);
  const posted = sale.status === "posted";
  const left = posted ? leftToPay(sale) : 0;
  const returned = sale.returns.reduce((sum, r) => sum + r.amount, 0);
  const status = returnedAll(sale)
    ? "returned"
    : left === 0
      ? "paid"
      : paid > 0
        ? "partly"
        : "unpaid";
  // Cancelled before anybody paid: nothing to say.
  if (!posted && sale.payments.length === 0) return null;

  return (
    <Section title={t("title")} titleId="payment">
      <div className={cn(cardClass, "flex flex-col gap-4")}>
        {posted && (
          <div>
            <Chip>{t(`statuses.${status}`)}</Chip>
          </div>
        )}
        {sale.payments.length > 0 && (
          <ul aria-labelledby="payment" className="divide-y">
            {sale.payments.map((payment) => {
              const method = t(`methods.${payment.method}`);
              const out = payment.direction === "out";
              return (
                <li
                  key={payment.id}
                  className="flex items-baseline justify-between gap-3 py-3 first:pt-0"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {out ? t("givenBack", { method }) : method}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {formatDateTime(payment.createdAt, locale)}
                    </p>
                  </div>
                  <bdi className="shrink-0 font-medium tabular-nums">
                    {formatMoney(
                      out ? -payment.amount : payment.amount,
                      currency,
                      locale,
                    )}
                  </bdi>
                </li>
              );
            })}
          </ul>
        )}
        {left > 0 && (
          <>
            <dl className="space-y-1 border-t pt-3 first:border-0 first:pt-0">
              {returned > 0 && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt>{t("returnedLabel")}</dt>
                  <dd className="tabular-nums">
                    <bdi>{money(-returned)}</bdi>
                  </dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3">
                <dt>{t("paidLabel")}</dt>
                <dd className="tabular-nums">
                  <bdi>{money(paid)}</bdi>
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 text-lg font-bold">
                <dt>{t("leftLabel")}</dt>
                <dd className="tabular-nums">
                  <bdi>{money(left)}</bdi>
                </dd>
              </div>
            </dl>
            <TakePayment
              // After a payment or a return: an empty form, with a new id.
              key={sale.payments.length + sale.returns.length}
              shopId={shopId}
              invoiceId={sale.id}
              left={left}
              currency={currency}
              locale={locale}
            />
          </>
        )}
      </div>
    </Section>
  );
}
