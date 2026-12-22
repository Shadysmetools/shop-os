import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Chip, PageHeader } from "@/components/app/page-layout";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
import { formatDate } from "@/lib/format-stock";
import { can } from "@/lib/permissions";
import { purchaseStatuses } from "@/lib/purchasing/purchase-status";
import { SupabasePurchaseRepository } from "@/lib/purchasing/supabase-purchase-repository";
import { createClient } from "@/lib/supabase/server";

const filterSchema = z.object({
  status: z.enum(purchaseStatuses).optional().catch(undefined),
  supplier: z.uuid().optional().catch(undefined),
});

// Purchase orders (T-PUR-1, PRD 05 "Purchase orders list"): newest first,
// filtered by status or by supplier. Owners and managers: the totals are
// cost prices (T-INV-8).
export default async function PurchasesPage({
  searchParams,
}: PageProps<"/app/purchases">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Purchases");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const { shop } = membership;
  const { status, supplier } = filterSchema.parse(await searchParams);
  const orders = await new SupabasePurchaseRepository(
    await createClient(),
  ).list(shop.id, { status, supplierId: supplier });
  const add = (
    <Link href="/app/purchases/new" className={buttonVariants()}>
      {t("list.add")}
    </Link>
  );

  if (orders.length === 0 && !status && !supplier)
    return (
      <Page>
        <PageHeader
          title={t("list.emptyTitle")}
          description={t("list.emptyBody")}
        />
        <div>{add}</div>
      </Page>
    );

  const href = (next: string | undefined) => {
    const query = new URLSearchParams();
    if (next) query.set("status", next);
    if (supplier) query.set("supplier", supplier);
    const text = query.toString();
    return `/app/purchases${text ? `?${text}` : ""}`;
  };
  return (
    <Page size="wide">
      <PageHeader title={t("list.title")} actions={add} />
      <nav aria-label={t("list.filterLabel")} className="flex flex-wrap gap-2">
        {[undefined, ...purchaseStatuses].map((tab) => (
          <Link
            key={tab ?? "all"}
            href={href(tab)}
            aria-current={tab === status ? "page" : undefined}
            className={buttonVariants({
              variant: tab === status ? "default" : "outline",
              size: "sm",
            })}
          >
            {tab ? t(`statuses.${tab}`) : t("list.all")}
          </Link>
        ))}
      </nav>
      {supplier && (
        <p className="text-sm">
          {orders[0]
            ? t("list.oneSupplier", { name: orders[0].supplierName })
            : t("list.someSupplier")}{" "}
          <Link href={href(status)} className="underline underline-offset-4">
            {t("list.allSuppliers")}
          </Link>
        </p>
      )}

      {orders.length === 0 ? (
        <p className="text-muted-foreground">{t("list.none")}</p>
      ) : (
        <ul
          aria-label={t("list.title")}
          className="divide-y rounded-xl border bg-card shadow-sm"
        >
          {orders.map((order) => (
            <li
              key={order.id}
              className="relative flex items-center justify-between gap-3 px-4 py-3 focus-within:bg-primary-soft focus-within:ring-3 focus-within:ring-ring/50 hover:bg-primary-soft"
            >
              <div className="min-w-0">
                <Link
                  href={`/app/purchases/${order.id}`}
                  className="font-semibold after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                >
                  <bdi dir="ltr">{order.number}</bdi>
                </Link>
                <p className="text-sm wrap-anywhere">
                  <bdi>{order.supplierName}</bdi>
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatDate(order.createdAt, locale)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <bdi className="font-semibold tabular-nums">
                  {formatMoney(order.total, shop.currency, locale)}
                </bdi>
                <Chip>{t(`statuses.${order.status}`)}</Chip>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
