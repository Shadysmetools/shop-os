import { getTranslations } from "next-intl/server";

import { ProductSearchInput } from "@/components/products/product-search-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { Category } from "@/lib/products/category-repository";

const selectClass =
  "h-11 rounded-lg border border-input bg-transparent px-2.5 text-sm";

// Search box + category filter. A plain GET form: it puts ?q=&category= in
// the URL and the page reads them. A barcode scanner types like a keyboard
// and ends with Enter, which submits the form: no extra code needed.
export async function ProductFilters({
  query,
  categoryId,
  categories,
}: {
  query: string;
  categoryId: string | null;
  categories: Category[];
}) {
  const t = await getTranslations("Products.list");

  return (
    <form method="get" role="search" className="flex flex-wrap items-end gap-3">
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <Label htmlFor="q">{t("searchLabel")}</Label>
        <ProductSearchInput
          id="q"
          name="q"
          type="search"
          className="md:h-11"
          defaultValue={query}
          placeholder={t("searchPlaceholder")}
          autoComplete="off"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="category">{t("categoryLabel")}</Label>
        <select
          id="category"
          name="category"
          defaultValue={categoryId ?? ""}
          className={selectClass}
        >
          <option value="">{t("allCategories")}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="outline" className="h-11">
        {t("searchButton")}
      </Button>
    </form>
  );
}
