import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import { NoOpenShop } from "@/components/app/no-open-shop";
import { Page } from "@/components/app/page";
import { cardClass, PageHeader, Section } from "@/components/app/page-layout";
import { AdjustStockForm } from "@/components/products/adjust-stock-form";
import { CostHistory } from "@/components/products/cost-history";
import { StockHistory } from "@/components/products/stock-history";
import { SupabaseCostHistory } from "@/lib/purchasing/costing/cost-history";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, getMyMemberships, requireUser } from "@/lib/auth";
import { formatQty } from "@/lib/format-stock";
import { can } from "@/lib/permissions";
import { ProductService } from "@/lib/products/product-service";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { SupabaseStockRepository } from "@/lib/stock/supabase-stock-repository";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

const HISTORY_LIMIT = 50;

// A product's page (T-INV-3, PRD 02 "Product detail"): on hand and the
// stock history for everyone in the shop; "Adjust stock" and "Edit" for
// owners and managers. Another shop's product, or a made-up id, is "not
// found" (RLS hides other shops' rows).
export default async function ProductPage({
  params,
}: PageProps<"/app/products/[id]">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership) return <NoOpenShop memberships={await getMyMemberships()} />;

  const { id } = await params;
  const supabase = await createClient();
  const product = await new ProductService(
    new SupabaseProductRepository(supabase),
  ).get(membership.shop.id, id);
  if (!product) notFound();

  const stock = new SupabaseStockRepository(supabase);
  const canManage = can(membership.role, "products.manage");
  const [levels, movements, costChanges] = await Promise.all([
    stock.levels(membership.shop.id, [id]),
    stock.history(id, HISTORY_LIMIT),
    // T-PUR-3: costs are an owner's or a manager's (T-INV-8).
    canManage
      ? new SupabaseCostHistory(supabase).list(membership.shop.id, id)
      : [],
  ]);

  const { onHand, reserved, available } = levels.get(id) ?? {
    onHand: 0,
    reserved: 0,
    available: 0,
  };

  const t = await getTranslations("Stock");
  const tUnits = await getTranslations("Products.form.units");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const name =
    (locale === "ar"
      ? (product.nameAr ?? product.nameEn)
      : (product.nameEn ?? product.nameAr)) ?? "";

  return (
    <Page size="wide">
      <PageHeader
        back={
          <Link
            href="/app/products"
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("back")}
          </Link>
        }
        title={<bdi>{name}</bdi>}
        description={
          product.sku && (
            <p className="text-sm">
              <bdi>{t("sku", { sku: product.sku })}</bdi>
            </p>
          )
        }
        actions={
          canManage && (
            <Link
              href={`/app/products/${id}/edit`}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("edit")}
            </Link>
          )
        }
      />

      <section
        aria-labelledby="on-hand"
        className={cn(cardClass, "flex flex-col gap-1")}
      >
        <h2 id="on-hand" className="text-sm text-muted-foreground">
          {t("onHand")}
        </h2>
        <p className="text-3xl font-bold tabular-nums">
          {formatQty(onHand, locale, false)}{" "}
          <span className="text-base font-normal">{tUnits(product.unit)}</span>
        </p>
        {/* T-SAL-2: held for confirmed orders, and what is left to sell. */}
        <dl className="mt-2 grid grid-cols-2 gap-3 border-t pt-3">
          {(
            [
              ["reserved", reserved],
              ["available", available],
            ] as const
          ).map(([key, qty]) => (
            <div key={key} className="flex flex-col">
              <dt className="text-sm text-muted-foreground">{t(key)}</dt>
              <dd className="text-lg font-semibold tabular-nums">
                {/* Keeps the minus of "-3" on the left in Arabic. */}
                <bdi dir="ltr">{formatQty(qty, locale, false)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
        {available < 0 && (
          <p className="mt-1 text-sm text-destructive">{t("overReserved")}</p>
        )}
      </section>

      {canManage && (
        <section className={cardClass}>
          <AdjustStockForm productId={id} hasMovements={movements.length > 0} />
        </section>
      )}

      <Section title={t("history")} titleId="history">
        <StockHistory
          movements={movements}
          limit={HISTORY_LIMIT}
          locale={locale}
          canManage={canManage}
        />
      </Section>

      {canManage && (
        <Section title={t("cost.title")} titleId="cost-history">
          <CostHistory
            changes={costChanges}
            currency={membership.shop.currency}
            locale={locale}
          />
        </Section>
      )}
    </Page>
  );
}
