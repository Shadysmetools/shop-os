import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import {
  cardClass,
  Chip,
  PageHeader,
  Section,
} from "@/components/app/page-layout";
import { PurchaseOrderLinks } from "@/components/purchasing/purchase-order-links";
import { PurchaseOrderSteps } from "@/components/purchasing/purchase-order-steps";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
import { formatDate, formatDateTime, formatQty } from "@/lib/format-stock";
import { canSharePurchaseOrder } from "@/lib/invoice-pdf/purchase-order-share";
import { can } from "@/lib/permissions";
import {
  canEdit,
  canReceive,
  transition,
} from "@/lib/purchasing/purchase-status";
import { SupabasePurchaseRepository } from "@/lib/purchasing/supabase-purchase-repository";
import { productName } from "@/lib/sales/product-name";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

// One purchase order (T-PUR-1). The buttons follow its status. Another shop's
// order is "not found".
export default async function PurchaseOrderPage({
  params,
  searchParams,
}: PageProps<"/app/purchases/[id]">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { shop } = membership;
  const order = await new SupabasePurchaseRepository(await createClient()).get(
    shop.id,
    id.data,
  );
  if (!order) notFound();

  const t = await getTranslations("Purchases");
  const tUnits = await getTranslations("Purchases.units");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);
  const canSend = transition(order, "sent").ok;
  const canCancel = transition(order, "cancelled").ok;

  return (
    <Page>
      <PageHeader
        back={
          <Link
            href="/app/purchases"
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("detail.back")}
          </Link>
        }
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {t("detail.type")} <bdi dir="ltr">{order.number}</bdi>
            </span>
            <Chip>{t(`statuses.${order.status}`)}</Chip>
          </span>
        }
        actions={
          canSharePurchaseOrder(order) && <PurchaseOrderLinks id={order.id} />
        }
      />

      {(await searchParams).share === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          {t("pdf.shareFailed")}
        </p>
      )}
      {order.status === "draft" && (
        <p className="text-sm text-muted-foreground">{t("pdf.sendHint")}</p>
      )}

      <dl className={cn(cardClass, "grid gap-x-6 gap-y-4 sm:grid-cols-3")}>
        <div>
          <dt className="text-sm text-muted-foreground">
            {t("detail.supplier")}
          </dt>
          <dd className="font-medium wrap-anywhere">
            <Link
              href={`/app/contacts/${order.supplierId}`}
              className="underline underline-offset-4"
            >
              <bdi>{order.supplierName}</bdi>
            </Link>
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">
            {t("detail.expected")}
          </dt>
          <dd className="font-medium">
            {order.expectedDate
              ? formatDate(order.expectedDate, locale)
              : t("detail.noDate")}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t("detail.date")}</dt>
          <dd className="font-medium">
            {formatDateTime(order.createdAt, locale)}
            {order.createdByName && (
              <span className="block text-sm font-normal text-muted-foreground">
                <bdi>{order.createdByName}</bdi>
              </span>
            )}
          </dd>
        </div>
      </dl>

      <Section title={t("detail.lines")} titleId="lines">
        <div className={cn(cardClass, "space-y-3")}>
          <ul aria-labelledby="lines" className="divide-y">
            {order.lines.map((line) => (
              <li
                key={line.productId}
                className="flex items-baseline justify-between gap-3 py-3 first:pt-0"
              >
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">
                    <bdi>{productName(line, locale)}</bdi>
                  </p>
                  <p
                    dir="ltr"
                    className="text-sm text-muted-foreground tabular-nums rtl:text-end"
                  >
                    {formatQty(line.qty, locale, false)}{" "}
                    <bdi>{tUnits(line.unit)}</bdi> ×{" "}
                    <bdi>{money(line.unitCost)}</bdi>
                  </p>
                  {order.status !== "draft" && (
                    <p className="text-sm font-medium tabular-nums">
                      {t.rich("detail.received", {
                        received: formatQty(line.qtyReceived, locale, false),
                        ordered: formatQty(line.qty, locale, false),
                        // One left-to-right run: "6 / 10", never "10 / 6".
                        n: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                      })}
                    </p>
                  )}
                </div>
                <bdi className="shrink-0 font-medium tabular-nums">
                  {money(line.lineTotal)}
                </bdi>
              </li>
            ))}
          </ul>
          <p className="flex items-baseline justify-between gap-3 border-t pt-3 text-lg font-bold">
            <span>{t("detail.total")}</span>
            <bdi className="tabular-nums">{money(order.total)}</bdi>
          </p>
        </div>
      </Section>

      {order.status !== "draft" && (
        <Section title={t("detail.history")} titleId="history">
          {order.receipts.length === 0 ? (
            <p className="text-muted-foreground">{t("detail.historyEmpty")}</p>
          ) : (
            <ol aria-labelledby="history" className="flex flex-col gap-3">
              {order.receipts.map((receipt) => (
                <li key={receipt.id} className={cn(cardClass, "space-y-2")}>
                  <p className="font-medium">
                    {formatDateTime(receipt.receivedAt, locale)}
                    {receipt.receivedByName && (
                      <span className="ms-2 text-sm font-normal text-muted-foreground">
                        {t.rich("detail.receivedBy", {
                          name: receipt.receivedByName,
                          b: (chunks) => <bdi>{chunks}</bdi>,
                        })}
                      </span>
                    )}
                  </p>
                  <ul className="text-sm">
                    {receipt.lines.map((line) => (
                      <li
                        key={line.productId}
                        className="flex justify-between gap-3"
                      >
                        <bdi className="min-w-0 wrap-anywhere">
                          {productName(line, locale)}
                        </bdi>
                        <span dir="ltr" className="shrink-0 tabular-nums">
                          {formatQty(line.qty, locale, false)}{" "}
                          <bdi>{tUnits(line.unit)}</bdi> ×{" "}
                          <bdi>{money(line.unitCost)}</bdi>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {receipt.note && (
                    <p className="text-sm text-muted-foreground">
                      <bdi>{receipt.note}</bdi>
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Section>
      )}

      {(canSend || canCancel || canEdit(order) || canReceive(order)) && (
        <PurchaseOrderSteps
          // A new status: forget the last answer.
          key={order.status}
          shopId={shop.id}
          id={order.id}
          canSend={canSend}
          canCancel={canCancel}
        >
          {canReceive(order) && (
            <Link
              href={`/app/purchases/${order.id}/receive`}
              className={buttonVariants()}
            >
              {t("receive.button")}
            </Link>
          )}
          {canEdit(order) && (
            <Link
              href={`/app/purchases/${order.id}/edit`}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("detail.edit")}
            </Link>
          )}
        </PurchaseOrderSteps>
      )}
    </Page>
  );
}
