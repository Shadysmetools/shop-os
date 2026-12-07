import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

// "Page 2 of 5" with Previous / Next links that keep the search and the
// category. The database does the paging (range), not the browser.
export async function ProductPager({
  page,
  pageSize,
  total,
  query,
  categoryId,
}: {
  page: number;
  pageSize: number;
  total: number;
  query: string;
  categoryId: string | null;
}) {
  const t = await getTranslations("Products.list");
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const hrefFor = (target: number) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (categoryId) params.set("category", categoryId);
    if (target > 1) params.set("page", String(target));
    const text = params.toString();
    return text ? `/app/products?${text}` : "/app/products";
  };
  const link = buttonVariants({ variant: "outline", size: "sm" });

  return (
    <nav
      aria-label={t("pages")}
      className="flex flex-wrap items-center justify-between gap-2 text-sm"
    >
      <p className="text-muted-foreground">
        {t("count", { total })} · {t("pageOf", { page, pages })}
      </p>
      <div className="flex gap-2">
        {page > 1 && (
          <Link href={hrefFor(Math.min(page - 1, pages))} className={link}>
            {t("previous")}
          </Link>
        )}
        {page < pages && (
          <Link href={hrefFor(page + 1)} className={link}>
            {t("next")}
          </Link>
        )}
      </div>
    </nav>
  );
}
