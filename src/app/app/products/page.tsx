import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { ProductFilters } from "@/components/products/product-filters";
import { ProductPager } from "@/components/products/product-pager";
import { ProductTable } from "@/components/products/product-table";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import {
  looksLikeBarcode,
  ProductService,
} from "@/lib/products/product-service";
import { SupabaseCategoryRepository } from "@/lib/products/supabase-category-repository";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { SupabaseStockRepository } from "@/lib/stock/supabase-stock-repository";
import { createClient } from "@/lib/supabase/server";
import { productSearchSchema } from "@/lib/validation/products";

// Products list (T-INV-2, PRD 02 "Products list"). Every role may look;
// only owners and managers add products. Search,
// category and page are in the URL (?q=&category=&page=), so a plain form
// works, the back button works, and a scanner's Enter just submits.
export default async function ProductsPage({
  searchParams,
}: PageProps<"/app/products">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.view"))
    return <NotAllowed />;

  const t = await getTranslations("Products.list");
  const locale = (await getLocale()) as "ar" | "en";
  const shop = membership.shop;
  const canManage = can(membership.role, "products.manage");

  const supabase = await createClient();
  const service = new ProductService(new SupabaseProductRepository(supabase));
  const params = await searchParams;

  // T-INV-7: a scanned (or typed) barcode opens its product. A redirect
  // isn't kept in the history, so Back goes to the list, not to the scan.
  const { q } = productSearchSchema.parse(params);
  const scanned = q ? await service.findByBarcode(shop.id, q) : null;
  if (scanned) redirect(`/app/products/${scanned.id}`);

  const [result, categories] = await Promise.all([
    service.search(shop.id, params),
    new SupabaseCategoryRepository(supabase).list(shop.id),
  ]);
  // On hand for this page's products: one query, no N+1.
  const onHand = await new SupabaseStockRepository(supabase).onHandMany(
    shop.id,
    result.items.map((p) => p.id),
  );
  const filtered = result.query !== "" || result.categoryId !== null;

  // A brand-new shop: no products at all, so no search box either.
  if (result.total === 0 && !filtered) {
    return (
      <div className="flex flex-col items-start gap-3">
        <h1 className="text-2xl font-bold">{t("emptyTitle")}</h1>
        <p className="text-muted-foreground">
          {canManage ? t("emptyBody") : t("emptyBodyViewer")}
        </p>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Link href="/app/products/new" className={buttonVariants()}>
              {t("addFirst")}
            </Link>
            <Link
              href="/app/products/import"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("importCsv")}
            </Link>
            <Link
              href="/app/products/categories"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("categories")}
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Link
              href="/app/products/import"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("importCsv")}
            </Link>
            <Link
              href="/app/products/categories"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("categories")}
            </Link>
            <Link href="/app/products/new" className={buttonVariants()}>
              {t("addProduct")}
            </Link>
          </div>
        )}
      </div>

      <ProductFilters
        query={result.query}
        categoryId={result.categoryId}
        categories={categories}
      />

      {result.items.length === 0 && looksLikeBarcode(result.query) ? (
        // An unknown barcode: offer to create the product (T-INV-7).
        <div className="flex flex-col items-start gap-2">
          <p className="text-muted-foreground">
            {t("noBarcode", { barcode: result.query })}
          </p>
          {canManage && (
            <Link
              href={`/app/products/new?barcode=${encodeURIComponent(result.query)}`}
              className={buttonVariants()}
            >
              {t("createWithBarcode")}
            </Link>
          )}
        </div>
      ) : result.items.length === 0 ? (
        <p className="text-muted-foreground">
          {t("noMatches")}{" "}
          <Link href="/app/products" className="underline underline-offset-4">
            {t("clear")}
          </Link>
        </p>
      ) : (
        <ProductTable
          products={result.items}
          categories={categories}
          currency={shop.currency}
          locale={locale}
          onHand={onHand}
        />
      )}

      <ProductPager
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        query={result.query}
        categoryId={result.categoryId}
      />
    </div>
  );
}
