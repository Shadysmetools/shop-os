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
import { formatQty } from "@/lib/format-stock";
import type { Category } from "@/lib/products/category-repository";
import type { Product } from "@/lib/products/product-repository";

// The products table (T-UX-2): name, SKU, category, price and the quantity on
// hand (red badge at or below min stock). No cost column: cost prices live
// on the product page, for owners and managers.
export async function ProductTable({
  products,
  categories,
  currency,
  locale,
  onHand,
}: {
  products: Product[];
  categories: Category[];
  currency: string;
  locale: "ar" | "en";
  onHand: Map<string, number>; // product id -> quantity on hand
}) {
  const t = await getTranslations("Products.list");
  const tUnits = await getTranslations("Products.form.units");
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  // The name in the current language, else the other one (one is required).
  const nameOf = (p: Product) =>
    (locale === "ar" ? (p.nameAr ?? p.nameEn) : (p.nameEn ?? p.nameAr)) ?? "";

  return (
    <div className="max-w-5xl">
      <Table aria-label={t("title")}>
        <TableHeader>
          <TableRow>
            <TableHead>{t("name")}</TableHead>
            <TableHead className="hidden sm:table-cell">{t("sku")}</TableHead>
            <TableHead className="hidden sm:table-cell">
              {t("category")}
            </TableHead>
            <TableHead className="text-end">{t("price")}</TableHead>
            <TableHead className="text-end">{t("quantity")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((p) => (
            <TableRow key={p.id}>
              <TableCell className="whitespace-normal">
                {/* Everyone opens the product page (stock and history);
                  owners and managers find "Edit" there (T-INV-3). */}
                <Link
                  href={`/app/products/${p.id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {nameOf(p)}
                </Link>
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
              <TableCell className="text-end">
                <QuantityCell
                  qty={onHand.get(p.id) ?? 0}
                  low={p.minStock > 0 && (onHand.get(p.id) ?? 0) <= p.minStock}
                  label={t("lowBadge")}
                  unit={tUnits(p.unit)}
                  locale={locale}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function QuantityCell({
  qty,
  low,
  label,
  unit,
  locale,
}: {
  qty: number;
  low: boolean;
  label: string;
  unit: string;
  locale: "ar" | "en";
}) {
  const text = `${formatQty(qty, locale, false)} ${unit}`;
  if (!low) return <span>{text}</span>;
  // Red AND a word, so it is not colour alone.
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <span className="font-semibold text-red-700 dark:text-red-400">
        {text}
      </span>
      <span className="rounded bg-red-100 px-1.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-200">
        {label}
      </span>
    </span>
  );
}
