import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { formatMoney } from "@/lib/format-money";
import { formatDateTime } from "@/lib/format-stock";
import type { CostChange } from "@/lib/purchasing/costing/cost-history";

// T-PUR-3: each change of the product's cost, newest first, with what
// caused it: a delivery (linked to its purchase order) or a change by hand.
// Owners and managers only: the page doesn't render it for anyone else.
export async function CostHistory({
  changes,
  currency,
  locale,
}: {
  changes: CostChange[];
  currency: string;
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Stock.cost");
  if (changes.length === 0)
    return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  const money = (amount: number) => formatMoney(amount, currency, locale);

  return (
    <ol aria-labelledby="cost-history" className="flex flex-col divide-y">
      {changes.map((change, i) => (
        <li key={i} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
          <p className="font-medium tabular-nums">
            {/* "old → new", left to right in Arabic too. */}
            <bdi dir="ltr">
              {money(change.oldCost)} → {money(change.newCost)}
            </bdi>
          </p>
          <p className="text-sm text-muted-foreground">
            {formatDateTime(change.at, locale)}
            {" · "}
            {change.order ? (
              <>
                {t("fromOrder")}{" "}
                <Link
                  href={`/app/purchases/${change.order.id}`}
                  className="underline underline-offset-4"
                >
                  <bdi>{change.order.number}</bdi>
                </Link>
              </>
            ) : (
              t("byHand")
            )}
          </p>
          {change.byName && (
            <p className="text-sm text-muted-foreground">
              {t.rich("by", {
                name: change.byName,
                b: (chunks) => <bdi>{chunks}</bdi>,
              })}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
