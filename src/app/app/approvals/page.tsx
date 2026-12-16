import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { cardClass, PageHeader } from "@/components/app/page-layout";
import { DecideDiscount } from "@/components/sales/decide-discount";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney, formatPercent } from "@/lib/format-money";
import { formatDateTime } from "@/lib/format-stock";
import { can } from "@/lib/permissions";
import { isBelowCost, marginPercent } from "@/lib/pricing";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

// T-SAL-5 (PRD 04 SAL-7, D1): the discounts over 20% that wait for the owner:
// who gave it, how much, and what it does to the margin. Only the owner.
export default async function ApprovalsPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "discounts.approveOver20"))
    return <NotAllowed />;

  const { shop } = membership;
  const waiting = await new SupabaseSalesRepository(
    await createClient(),
  ).pendingApprovals(shop.id);
  const t = await getTranslations("Sales");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);
  const margin = (cost: number, price: number) => {
    const percent = marginPercent(cost, price);
    return percent === null ? "-" : formatPercent(percent);
  };

  return (
    <Page size="narrow">
      <PageHeader
        title={t("approval.title")}
        description={t("approval.about")}
      />
      {waiting.length === 0 ? (
        <p>{t("approval.empty")}</p>
      ) : (
        <ul className="space-y-4">
          {waiting.map(({ orderId, cost, subtotal, total, ...order }) => {
            const rows: [string, string][] = [
              [t("approval.discount"), formatPercent(order.discountPct)],
              [t("discount.before"), money(subtotal)],
              [t("detail.total"), money(total)],
              [
                t("approval.margin"),
                cost === null
                  ? t("approval.noCost")
                  : `${margin(cost, subtotal)} → ${margin(cost, total)}`,
              ],
            ];
            return (
              <li key={orderId} className={cn(cardClass, "space-y-4")}>
                <div>
                  <h2 className="text-lg font-semibold">
                    <Link
                      href={`/app/sales/${orderId}`}
                      className="underline underline-offset-4"
                    >
                      <bdi dir="ltr">{order.number}</bdi>
                    </Link>
                  </h2>
                  <p className="wrap-anywhere">
                    {t("detail.customer")}: <bdi>{order.contactName}</bdi>
                  </p>
                  {order.sellerName && (
                    <p className="wrap-anywhere">
                      {t("detail.seller")}: <bdi>{order.sellerName}</bdi>
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {formatDateTime(order.createdAt, locale)}
                  </p>
                </div>
                <dl className="space-y-1">
                  {rows.map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-baseline justify-between gap-3"
                    >
                      <dt>{label}</dt>
                      <dd className="text-end font-medium tabular-nums">
                        {cost === null ? (
                          <bdi>{value}</bdi>
                        ) : (
                          <bdi dir="ltr">{value}</bdi>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                {cost !== null && isBelowCost(cost, total) && (
                  <p className="text-sm font-medium text-destructive">
                    {t("approval.loss", { amount: money(cost - total) })}
                  </p>
                )}
                <DecideDiscount
                  shopId={shop.id}
                  id={orderId}
                  number={order.number}
                />
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
