import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import {
  cardClass,
  Chip,
  PageHeader,
  Section,
} from "@/components/app/page-layout";
import { DecideDiscount } from "@/components/sales/decide-discount";
import { InvoiceLinks } from "@/components/sales/invoice-links";
import { LineDiscount, SaleDiscount } from "@/components/sales/sale-discount";
import { SalePayments } from "@/components/sales/sale-payments";
import { SaleReturns } from "@/components/sales/sale-returns";
import { SaleSteps } from "@/components/sales/sale-steps";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney, formatPercent } from "@/lib/format-money";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import { amountPaid, biggestDiscount } from "@/lib/pricing";
import { can } from "@/lib/permissions";
import { discountPolicy } from "@/lib/sales/discount-policy";
import { productName } from "@/lib/sales/product-name";
import { canReturn } from "@/lib/sales/returns";
import { transition } from "@/lib/sales/sales-status";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { saleIdParam } from "@/lib/validation/sales";

// A quotation, an order or an invoice (T-SAL-1). The buttons follow its
// status. Another shop's document, or another cashier's (D4), is "not found".
export default async function SalePage({
  params,
  searchParams,
}: PageProps<"/app/sales/[id]">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const id = saleIdParam.safeParse((await params).id);
  if (!id.success) notFound();
  const { shop, role } = membership;
  const sale = await new SupabaseSalesRepository(await createClient()).get(
    shop.id,
    id.data,
  );
  if (!sale) notFound();

  const t = await getTranslations("Sales");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);
  const discount = biggestDiscount(sale.lines, sale.discountPct);
  const next = transition(sale, "converted").ok
    ? discountPolicy.check(discount, role) === "ok"
      ? "confirm"
      : "ask"
    : sale.type === "order" && transition(sale, "invoiced").ok
      ? "invoice"
      : null;
  const paid = amountPaid(sale.payments);
  const quickSale = sale.type === "invoice" && sale.related.length === 0;
  // T-SAL-5: the owner answers here too; a "no" is how they cancel it.
  const waits = sale.status === "pending";
  const decides = waits && can(role, "discounts.approveOver20");
  const names = Object.fromEntries(
    sale.lines.map((line) => [line.productId, productName(line, locale)]),
  );
  const { approval } = sale;
  const canCancel =
    !decides &&
    sale.returns.length === 0 &&
    transition(sale, "cancelled").ok &&
    (sale.type !== "invoice" || can(role, "sales.cancelInvoice"));

  return (
    <Page size="wide">
      <PageHeader
        back={
          <Link
            href={`/app/sales?type=${sale.type}`}
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("detail.back")}
          </Link>
        }
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {t(`types.${sale.type}`)} <bdi dir="ltr">{sale.number}</bdi>
            </span>
            <Chip>{t(`statuses.${sale.status}`)}</Chip>
          </span>
        }
        actions={
          <>
            {canReturn(sale) && (
              <Link
                href={`/app/sales/${sale.id}/return`}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("returns.open")}
              </Link>
            )}
            {sale.type === "invoice" && sale.status === "posted" && (
              <InvoiceLinks id={sale.id} />
            )}
            {quickSale && (
              <Link
                href={`/app/sales/${sale.id}/receipt`}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("quick.receipt")}
              </Link>
            )}
          </>
        }
      />

      {(await searchParams).share === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          {t("pdf.shareFailed")}
        </p>
      )}

      {approval && (
        <div className={cn(cardClass, "space-y-4")}>
          <p className="wrap-anywhere">
            {t(
              `approval.${
                approval.status === "rejected" && sale.status === "draft"
                  ? "tryAgain"
                  : approval.status
              }`,
              {
                name: approval.decidedBy ?? t("approval.owner"),
                percent: formatPercent(approval.discountPct),
                date: approval.decidedAt
                  ? formatDateTime(approval.decidedAt, locale)
                  : "",
              },
            )}
          </p>
          {decides && (
            <DecideDiscount
              shopId={shop.id}
              id={sale.id}
              number={sale.number}
              names={names}
            />
          )}
        </div>
      )}

      <dl className={cn(cardClass, "grid gap-x-6 gap-y-4 sm:grid-cols-3")}>
        <div>
          <dt className="text-sm text-muted-foreground">
            {t("detail.customer")}
          </dt>
          <dd className="font-medium wrap-anywhere">
            {sale.contactId ? (
              <Link
                href={`/app/contacts/${sale.contactId}`}
                className="underline underline-offset-4"
              >
                <bdi>{sale.contactName}</bdi>
              </Link>
            ) : (
              t("list.noCustomer")
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t("detail.date")}</dt>
          <dd className="font-medium">
            {formatDateTime(sale.createdAt, locale)}
          </dd>
        </div>
        {sale.sellerName && (
          <div>
            <dt className="text-sm text-muted-foreground">
              {t("detail.seller")}
            </dt>
            <dd className="font-medium wrap-anywhere">
              <bdi>{sale.sellerName}</bdi>
            </dd>
          </div>
        )}
      </dl>

      <Section title={t("detail.lines")} titleId="lines">
        <div className={cn(cardClass, "space-y-3")}>
          <ul aria-labelledby="lines" className="divide-y">
            {sale.lines.map((line) => (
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
                    <bdi>{t(`units.${line.unit}`)}</bdi> ×{" "}
                    <bdi>{money(line.unitPrice)}</bdi>
                    <LineDiscount pct={line.discountPct} />
                  </p>
                </div>
                <bdi className="shrink-0 font-medium tabular-nums">
                  {money(line.lineTotal)}
                </bdi>
              </li>
            ))}
          </ul>
          <div className="space-y-1 border-t pt-3">
            <SaleDiscount
              lines={sale.lines}
              discountPct={sale.discountPct}
              money={money}
            />
            <p className="flex items-baseline justify-between gap-3 text-lg font-bold">
              <span>{t("detail.total")}</span>
              <bdi className="tabular-nums">{money(sale.total)}</bdi>
            </p>
          </div>
        </div>
      </Section>

      <SaleReturns
        returns={sale.returns}
        names={names}
        currency={shop.currency}
        locale={locale}
      />

      {sale.type === "invoice" && (
        <SalePayments
          sale={sale}
          shopId={shop.id}
          currency={shop.currency}
          locale={locale}
        />
      )}

      {(next || canCancel) && (
        <SaleSteps
          // A new status: forget the last answer.
          key={sale.status}
          shopId={shop.id}
          id={sale.id}
          type={sale.type}
          next={next}
          canCancel={canCancel}
          quickSale={quickSale}
          waits={waits}
          paid={paid > 0 ? money(paid) : undefined}
          over={{
            currency: shop.currency,
            locale,
            canGoOn: can(role, "contacts.creditLimit"),
          }}
          names={names}
        >
          {sale.status === "draft" && (
            <Link
              href={`/app/sales/${sale.id}/edit`}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("steps.edit")}
            </Link>
          )}
        </SaleSteps>
      )}

      {sale.related.length > 0 && (
        <Section title={t("detail.related")} titleId="related">
          <ul
            aria-labelledby="related"
            className="divide-y rounded-xl border bg-card shadow-sm"
          >
            {sale.related.map((other) => (
              <li key={other.id}>
                <Link
                  href={`/app/sales/${other.id}`}
                  className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 hover:bg-primary-soft"
                >
                  <span>
                    {t(`types.${other.type}`)}{" "}
                    <bdi dir="ltr" className="font-semibold">
                      {other.number}
                    </bdi>
                  </span>
                  <Chip>{t(`statuses.${other.status}`)}</Chip>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Page>
  );
}
