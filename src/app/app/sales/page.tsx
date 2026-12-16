import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Chip, PageHeader } from "@/components/app/page-layout";
import { Pager } from "@/components/app/pager";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
import { formatDate } from "@/lib/format-stock";
import { can } from "@/lib/permissions";
import { salesTypes, type SalesType } from "@/lib/sales/sales-status";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { SALES_PAGE_SIZE, salesListSchema } from "@/lib/validation/sales";

const listHref = (type: SalesType, page = 1) =>
  `/app/sales?type=${type}${page > 1 ? `&page=${page}` : ""}`;

// Quotations, orders and invoices (T-SAL-1, PRD 04 "Sales list"). Every role;
// a cashier gets only their own from the database (D4).
export default async function SalesPage({
  searchParams,
}: PageProps<"/app/sales">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const t = await getTranslations("Sales");
  const { type, page } = salesListSchema.parse(await searchParams);
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const { shop } = membership;
  const repo = new SupabaseSalesRepository(await createClient());
  const { items, total } = await repo.list(shop.id, {
    type,
    page,
    pageSize: SALES_PAGE_SIZE,
  });

  // An old link past the end: go to the last page.
  if (items.length === 0 && total > 0)
    redirect(listHref(type, Math.ceil(total / SALES_PAGE_SIZE)));

  const quickSale = (
    <Link href="/app/quick-sale" className={buttonVariants()}>
      {t("quick.title")}
    </Link>
  );
  // Every sale starts with a quotation, or is a quick sale (an invoice): none
  // of both means nothing at all yet.
  if (
    total === 0 &&
    type === "quotation" &&
    (await repo.list(shop.id, { type: "invoice", page: 1, pageSize: 1 }))
      .total === 0
  )
    return (
      <Page>
        <PageHeader
          title={t("list.emptyTitle")}
          description={t("list.emptyBody")}
        />
        <div className="flex flex-wrap gap-2">
          {quickSale}
          <Link
            href="/app/sales/new"
            className={buttonVariants({ variant: "outline" })}
          >
            {t("list.addFirst")}
          </Link>
        </div>
      </Page>
    );

  return (
    <Page size="wide">
      <PageHeader
        title={t("list.title")}
        actions={
          <>
            <Link
              href="/app/sales/new"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("list.add")}
            </Link>
            {quickSale}
          </>
        }
      />
      <nav aria-label={t("list.tabsLabel")} className="flex flex-wrap gap-2">
        {salesTypes.map((tab) => (
          <Link
            key={tab}
            href={listHref(tab)}
            aria-current={tab === type ? "page" : undefined}
            className={buttonVariants({
              variant: tab === type ? "default" : "outline",
            })}
          >
            {t(`list.tabs.${tab}`)}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="text-muted-foreground">{t(`list.none.${type}`)}</p>
      ) : (
        <>
          <ul
            aria-label={t(`list.tabs.${type}`)}
            className="divide-y rounded-xl border bg-card shadow-sm"
          >
            {items.map((sale) => (
              // The whole row opens the document.
              <li
                key={sale.id}
                className="relative flex items-center justify-between gap-3 px-4 py-3 focus-within:bg-primary-soft focus-within:ring-3 focus-within:ring-ring/50 hover:bg-primary-soft"
              >
                <div className="min-w-0">
                  <Link
                    href={`/app/sales/${sale.id}`}
                    className="font-semibold after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                  >
                    <bdi dir="ltr">{sale.number}</bdi>
                  </Link>
                  <p className="text-sm wrap-anywhere">
                    <bdi>{sale.contactName ?? t("list.noCustomer")}</bdi>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {formatDate(sale.createdAt, locale)}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <bdi className="font-semibold tabular-nums">
                    {formatMoney(sale.total, shop.currency, locale)}
                  </bdi>
                  <Chip>{t(`statuses.${sale.status}`)}</Chip>
                </div>
              </li>
            ))}
          </ul>
          <Pager
            page={page}
            pageSize={SALES_PAGE_SIZE}
            total={total}
            count={t("list.count", { total })}
            path="/app/sales"
            params={{ type }}
          />
        </>
      )}
    </Page>
  );
}
