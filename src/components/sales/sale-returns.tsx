import { getTranslations } from "next-intl/server";

import { cardClass, Section } from "@/components/app/page-layout";
import { formatMoney } from "@/lib/format-money";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import type { SaleReturn } from "@/lib/sales/sales-repository";

// What came back of an invoice, and why (T-SAL-6). Who did it is in the
// product's stock history.
export async function SaleReturns({
  returns,
  names,
  currency,
  locale,
}: {
  returns: SaleReturn[]; // oldest first
  names: Record<string, string>; // product id -> name
  currency: string;
  locale: "ar" | "en";
}) {
  if (returns.length === 0) return null;
  const t = await getTranslations("Sales");
  return (
    <Section title={t("returns.title")} titleId="returns">
      <div className={cardClass}>
        <ul aria-labelledby="returns" className="divide-y">
          {returns.map((one) => (
            <li
              key={one.id}
              className="flex items-baseline justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="font-medium">
                  {t(`returns.reasons.${one.reason}`)}
                </p>
                {one.lines.map(({ productId, qty }) => (
                  <p key={productId} className="text-sm wrap-anywhere">
                    <bdi>{names[productId]}</bdi>{" "}
                    <bdi dir="ltr">× {formatQty(qty, locale, false)}</bdi>
                  </p>
                ))}
                <p className="text-sm text-muted-foreground">
                  {formatDateTime(one.createdAt, locale)}
                </p>
                {one.refund > 0 && !one.refundMethod && (
                  <p className="text-sm text-muted-foreground">
                    {t("returns.kept")}:{" "}
                    <bdi>{formatMoney(one.refund, currency, locale)}</bdi>
                  </p>
                )}
              </div>
              <bdi className="shrink-0 font-medium tabular-nums">
                {formatMoney(-one.amount, currency, locale)}
              </bdi>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
