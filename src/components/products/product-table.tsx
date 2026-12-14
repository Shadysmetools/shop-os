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
import type { StockLevel } from "@/lib/stock/stock-repository";

// The products table (T-UX-2): name, SKU, category, price, the quantity on
// hand (red badge at or below min stock) and what is available: on hand minus
// what confirmed orders hold (T-SAL-2). No cost column: cost prices live
// on the product page, for owners and managers.
export async function ProductTable({
  products,
  categories,
  currency,
  locale,
  levels,
}: {
  products: Product[];
  categories: Category[];
  currency: string;
  locale: "ar" | "en";
  levels: Map<string, StockLevel>; // by product id
}) {
  const t = await getTranslations("Products.list");
  const tUnits = await getTranslations("Products.form.units");
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  // The name in the current language, else the other one (one is required).
  const nameOf = (p: Product) =>
    (locale === "ar" ? (p.nameAr ?? p.nameEn) : (p.nameEn ?? p.nameAr)) ?? "";

  const levelOf = (p: Product) =>
    levels.get(p.id) ?? { onHand: 0, reserved: 0, available: 0 };

  return (
    <>
      {/* Phones: one card per product (the whole card opens the product). */}
      <ul aria-label={t("title")} className="flex flex-col gap-3 md:hidden">
        {products.map((p) => {
          const { onHand, reserved, available } = levelOf(p);
          return (
            <li
              key={p.id}
              className="relative flex items-start justify-between gap-3 rounded-xl border bg-card p-4 shadow-sm focus-within:ring-3 focus-within:ring-ring/50"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <Link
                  href={`/app/products/${p.id}`}
                  className="font-semibold after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                >
                  {nameOf(p)}
                </Link>
                {p.sku && (
                  <span className="text-sm text-muted-foreground">
                    <bdi>{p.sku}</bdi>
                  </span>
                )}
                <span className="text-sm">
                  {formatMoney(p.salePrice, currency, locale)}
                </span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <QuantityCell
                  qty={onHand}
                  low={p.minStock > 0 && onHand <= p.minStock}
                  label={t("lowBadge")}
                  unit={tUnits(p.unit)}
                  locale={locale}
                />
                {/* Nothing held: available is the same number. */}
                {reserved > 0 && (
                  <span className="text-sm text-muted-foreground">
                    {t.rich("availableQty", {
                      qty: formatQty(available, locale, false),
                      // Keeps the minus of "-3" on the left in Arabic.
                      n: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                    })}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {/* From md up: the table. Each row is one big link (stretched). */}
      <div className="hidden max-w-5xl md:block">
        <Table aria-label={t("title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("name")}</TableHead>
              <TableHead>{t("sku")}</TableHead>
              <TableHead>{t("category")}</TableHead>
              <TableHead className="text-end">{t("price")}</TableHead>
              <TableHead className="text-end">{t("quantity")}</TableHead>
              <TableHead className="text-end">{t("available")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.map((p) => (
              <TableRow
                key={p.id}
                className="relative hover:bg-primary-soft focus-within:bg-primary-soft"
              >
                <TableCell className="whitespace-normal">
                  {/* Everyone opens the product page (stock and history);
                  owners and managers find "Edit" there (T-INV-3). */}
                  <Link
                    href={`/app/products/${p.id}`}
                    className="font-medium after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                  >
                    {nameOf(p)}
                  </Link>
                </TableCell>
                <TableCell>
                  {/* <bdi>: a Latin SKU keeps its own direction inside Arabic. */}
                  <bdi>{p.sku ?? t("none")}</bdi>
                </TableCell>
                <TableCell>
                  {(p.categoryId && categoryName.get(p.categoryId)) ??
                    t("none")}
                </TableCell>
                <TableCell className="text-end">
                  {formatMoney(p.salePrice, currency, locale)}
                </TableCell>
                <TableCell className="text-end">
                  <QuantityCell
                    qty={levelOf(p).onHand}
                    low={p.minStock > 0 && levelOf(p).onHand <= p.minStock}
                    label={t("lowBadge")}
                    unit={tUnits(p.unit)}
                    locale={locale}
                  />
                </TableCell>
                <TableCell className="text-end">
                  <bdi dir="ltr">
                    {formatQty(levelOf(p).available, locale, false)}
                  </bdi>{" "}
                  {tUnits(p.unit)}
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
