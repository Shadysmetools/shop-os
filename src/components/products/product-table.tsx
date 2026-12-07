import { getTranslations } from "next-intl/server";
import Link from "next/link";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney } from "@/lib/format-money";
import type { Category } from "@/lib/products/category-repository";
import type { Product } from "@/lib/products/product-repository";

// The products table. A server component: the cost column is only rendered
// for roles that may see it (showCost), so a cashier's browser never
// receives cost prices.
export async function ProductTable({
  products,
  categories,
  currency,
  locale,
  showCost,
  canEdit,
}: {
  products: Product[];
  categories: Category[];
  currency: string;
  locale: "ar" | "en";
  showCost: boolean;
  canEdit: boolean; // owner/manager: the name opens the edit form
}) {
  const t = await getTranslations("Products.list");
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  // The name in the current language, else the other one (one is required).
  const nameOf = (p: Product) =>
    (locale === "ar" ? (p.nameAr ?? p.nameEn) : (p.nameEn ?? p.nameAr)) ?? "";

  return (
    <Table aria-label={t("title")}>
      <TableHeader>
        <TableRow>
          <TableHead>{t("name")}</TableHead>
          <TableHead className="hidden sm:table-cell">{t("sku")}</TableHead>
          <TableHead className="hidden sm:table-cell">
            {t("category")}
          </TableHead>
          <TableHead className="text-end">{t("price")}</TableHead>
          {showCost && <TableHead className="text-end">{t("cost")}</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {products.map((p) => (
          <TableRow key={p.id}>
            <TableCell className="whitespace-normal">
              {canEdit ? (
                <Link
                  href={`/app/products/${p.id}/edit`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {nameOf(p)}
                </Link>
              ) : (
                <span className="font-medium">{nameOf(p)}</span>
              )}
              {/* On a phone the SKU column is hidden: show it here. */}
              {p.sku && (
                <span className="block text-xs text-muted-foreground sm:hidden">
                  <bdi>{p.sku}</bdi>
                </span>
              )}
            </TableCell>
            <TableCell className="hidden sm:table-cell">
              {/* <bdi>: a Latin SKU keeps its own direction inside Arabic. */}
              <bdi>{p.sku ?? t("none")}</bdi>
            </TableCell>
            <TableCell className="hidden sm:table-cell">
              {(p.categoryId && categoryName.get(p.categoryId)) ?? t("none")}
            </TableCell>
            <TableCell className="text-end">
              {formatMoney(p.salePrice, currency, locale)}
            </TableCell>
            {showCost && (
              <TableCell className="text-end">
                {formatMoney(p.costPrice, currency, locale)}
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
