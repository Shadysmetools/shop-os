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

  // Drop a column when every row shows "—".
  const showSku = products.some((p) => p.sku);
  const showCategory = products.some((p) => p.categoryId);
  const qtyOf = (p: Product) => onHand.get(p.id) ?? 0;

  return (
    <>
      {/* Below lg: one card per product, so name and quantity stay together. */}
      <ul className="flex flex-col gap-2 lg:hidden">
        {products.map((p) => (
          <li
            key={p.id}
            className="flex items-start justify-between gap-3 rounded-lg border p-3"
          >
            <div className="min-w-0">
              <Link
                href={`/app/products/${p.id}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {nameOf(p)}
              </Link>
              <span className="block text-xs text-muted-foreground">
                {p.sku && (
                  <>
                    <bdi>{p.sku}</bdi>
                    {" · "}
                  </>
                )}
                {formatMoney(p.salePrice, currency, locale)}
              </span>
            </div>
            <QuantityCell
              qty={qtyOf(p)}
              low={p.minStock > 0 && qtyOf(p) <= p.minStock}
              label={t("lowBadge")}
              unit={tUnits(p.unit)}
              locale={locale}
            />
          </li>
        ))}
      </ul>
      <div className="hidden max-w-5xl lg:block">
        <Table aria-label={t("title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("name")}</TableHead>
              {showSku && <TableHead>{t("sku")}</TableHead>}
              {showCategory && <TableHead>{t("category")}</TableHead>}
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
                </TableCell>
                {showSku && (
                  <TableCell>
                    {/* <bdi>: a Latin SKU keeps its own direction inside Arabic. */}
                    <bdi>{p.sku ?? t("none")}</bdi>
                  </TableCell>
                )}
                {showCategory && (
                  <TableCell>
                    {(p.categoryId && categoryName.get(p.categoryId)) ??
                      t("none")}
                  </TableCell>
                )}
                <TableCell className="text-end">
                  {formatMoney(p.salePrice, currency, locale)}
                </TableCell>
                <TableCell className="text-end">
                  <QuantityCell
                    qty={onHand.get(p.id) ?? 0}
                    low={
                      p.minStock > 0 && (onHand.get(p.id) ?? 0) <= p.minStock
                    }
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
    </>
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
