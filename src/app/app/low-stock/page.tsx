import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Card, PageHeader } from "@/components/app/page-layout";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import { can } from "@/lib/permissions";
import { loadLowStock } from "@/lib/purchasing/load-low-stock";
import { lowStockOrders } from "@/lib/purchasing/low-stock-orders";
import { createClient } from "@/lib/supabase/server";

// T-INV-4 (PRD 02 "Low stock"): products at or under their min stock, oldest
// first. Owners and managers only, like the stock form. The rows come from
// the open alerts the LowStockObserver keeps up to date; on hand is today's.
export default async function LowStockPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("LowStock");
  const tUnits = await getTranslations("Products.form.units");
  const locale = (await getLocale()) as "ar" | "en";
  const { alerts, items } = await loadLowStock(
    await createClient(),
    membership.shop.id,
    locale,
  );
  // T-PUR-1: who sells each one to us, and one order per supplier.
  const supplierOf = new Map(items.map((i) => [i.productId, i.supplier]));
  const orders = lowStockOrders(items);

  if (alerts.length === 0) {
    return (
      <Page>
        <PageHeader title={t("title")} />
        <Card className="flex flex-col items-start gap-3">
          <p className="font-medium">{t("emptyTitle")}</p>
          <p className="text-muted-foreground">{t("emptyBody")}</p>
          <Link href="/app/products" className={buttonVariants()}>
            {t("setMin")}
          </Link>
        </Card>
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader title={t("title")} description={t("intro")} />
      <Card className="flex flex-col gap-3">
        <h2 className="font-medium">{t("order.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("order.hint")}</p>
        <div className="flex flex-wrap gap-2">
          {orders.map(({ supplier, lines }) => (
            <Link
              key={supplier?.id ?? "none"}
              href={`/app/purchases/new?low=${supplier?.id ?? "none"}`}
              className={buttonVariants({ variant: "outline" })}
            >
              {supplier
                ? t("order.from", {
                    supplier: supplier.name,
                    count: lines.length,
                  })
                : t("order.noSupplier", { count: lines.length })}
            </Link>
          ))}
        </div>
      </Card>
      <Table aria-label={t("title")}>
        <TableHeader>
          <TableRow>
            <TableHead>{t("product")}</TableHead>
            <TableHead className="text-end">{t("onHand")}</TableHead>
            <TableHead className="text-end">{t("minStock")}</TableHead>
            <TableHead className="hidden md:table-cell">
              {t("supplier")}
            </TableHead>
            <TableHead className="hidden sm:table-cell">{t("since")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {alerts.map((a) => (
            <TableRow key={a.productId}>
              <TableCell className="whitespace-normal">
                <Link
                  href={`/app/products/${a.productId}`}
                  className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
                >
                  {/* The name in the current language, else the other one. */}
                  {(locale === "ar"
                    ? (a.nameAr ?? a.nameEn)
                    : (a.nameEn ?? a.nameAr)) ?? ""}
                </Link>
                {/* On a phone the date column is hidden: show it here. */}
                <span className="block text-xs text-muted-foreground sm:hidden">
                  {t("since")} {formatDateTime(a.since.toISOString(), locale)}
                </span>
              </TableCell>
              <TableCell className="text-end font-medium">
                {formatQty(a.onHand, locale, false)} {tUnits(a.unit)}
              </TableCell>
              <TableCell className="text-end">
                {formatQty(a.minStock, locale, false)}
              </TableCell>
              <TableCell className="hidden whitespace-normal md:table-cell">
                {supplierOf.get(a.productId)?.name ?? "-"}
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                {formatDateTime(a.since.toISOString(), locale)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Page>
  );
}
