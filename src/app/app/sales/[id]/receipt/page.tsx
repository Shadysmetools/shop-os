import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { cardClass, Chip } from "@/components/app/page-layout";
import { ReceiptActions } from "@/components/sales/receipt-actions";
import { LineDiscount, SaleDiscount } from "@/components/sales/sale-discount";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import { leftToPay } from "@/lib/pricing";
import { can } from "@/lib/permissions";
import { productName } from "@/lib/sales/product-name";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { saleIdParam } from "@/lib/validation/sales";

// The receipt of a quick sale (T-SAL-3): opens after Pay. A simple one to look
// at and print; the 80 mm layout, the logo and the PDF are T-SAL-7. Only quick
// sales. It says how it was paid and the change (T-SAL-4).
export default async function ReceiptPage({
  params,
}: PageProps<"/app/sales/[id]/receipt">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const id = saleIdParam.safeParse((await params).id);
  if (!id.success) notFound();
  const { shop } = membership;
  const sale = await new SupabaseSalesRepository(await createClient()).get(
    shop.id,
    id.data,
  );
  if (sale?.type !== "invoice" || sale.related.length > 0) notFound();

  const t = await getTranslations("Sales");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);
  const posted = sale.status === "posted";
  const left = leftToPay(sale);
  type Row = [key: string, label: string, amount: number];
  const rows = sale.payments.flatMap(
    ({ id, direction, method, amount, received }): Row[] => [
      direction === "in"
        ? [id, t(`pay.methods.${method}`), received ?? amount]
        : [
            id,
            t("pay.givenBack", { method: t(`pay.methods.${method}`) }),
            -amount,
          ],
      ...(received
        ? [[`${id}-change`, t("pay.changeLabel"), received - amount] as Row]
        : []),
    ],
  );
  // T-SAL-6: what came back, and what of it stayed on their account.
  const returned = sale.returns.reduce((sum, r) => sum + r.amount, 0);
  const kept = sale.returns
    .filter((r) => !r.refundMethod)
    .reduce((sum, r) => sum + r.refund, 0);
  if (returned > 0)
    rows.unshift(["returned", t("pay.returnedLabel"), -returned]);
  if (kept > 0) rows.push(["kept", t("returns.kept"), kept]);
  if (left > 0) rows.push(["left", t("pay.methods.account"), left]);
  return (
    <Page size="narrow">
      <article
        aria-labelledby="receipt"
        className={cn(cardClass, "space-y-4 print:border-0 print:shadow-none")}
      >
        <header className="space-y-1 text-center">
          <p className="text-xl font-bold wrap-anywhere">
            <bdi>{shop.name}</bdi>
          </p>
          <h1 id="receipt" className="font-semibold">
            {t("quick.receipt")} <bdi dir="ltr">{sale.number}</bdi>
          </h1>
          <p className="text-sm text-muted-foreground">
            {formatDateTime(sale.createdAt, locale)}
          </p>
          {sale.contactName && (
            <p className="wrap-anywhere">
              <bdi>{sale.contactName}</bdi>
            </p>
          )}
          {!posted && <Chip>{t(`statuses.${sale.status}`)}</Chip>}
        </header>
        <ul aria-label={t("detail.lines")} className="divide-y border-y">
          {sale.lines.map((line) => (
            <li
              key={line.productId}
              className="flex items-baseline justify-between gap-3 py-2"
            >
              <div className="min-w-0">
                <p className="wrap-anywhere">
                  <bdi>{productName(line, locale)}</bdi>
                </p>
                <p
                  dir="ltr"
                  className="text-sm text-muted-foreground tabular-nums rtl:text-end"
                >
                  {formatQty(line.qty, locale, false)} ×{" "}
                  <bdi>{money(line.unitPrice)}</bdi>
                  <LineDiscount pct={line.discountPct} />
                </p>
              </div>
              <bdi className="shrink-0 tabular-nums">
                {money(line.lineTotal)}
              </bdi>
            </li>
          ))}
        </ul>
        <SaleDiscount
          lines={sale.lines}
          discountPct={sale.discountPct}
          money={money}
        />
        <p className="flex items-baseline justify-between gap-3 text-xl font-bold">
          <span>{t("detail.total")}</span>
          <bdi className="tabular-nums">{money(sale.total)}</bdi>
        </p>
        {posted && (
          <>
            <dl className="space-y-1">
              {rows.map(([key, label, amount]) => (
                <div
                  key={key}
                  className="flex items-baseline justify-between gap-3"
                >
                  <dt>{label}</dt>
                  <dd className="tabular-nums">
                    <bdi>{money(amount)}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-center">{t("quick.thanks")}</p>
          </>
        )}
      </article>
      <ReceiptActions id={sale.id} canPrint={posted} />
    </Page>
  );
}
