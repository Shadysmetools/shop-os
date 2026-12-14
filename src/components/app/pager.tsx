import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

// "30 contacts · Page 2 of 5" with Previous / Next links, for a list that
// keeps its search in the address. The database does the paging.
export async function Pager({
  page,
  pageSize,
  total,
  count,
  path,
  params,
}: {
  page: number;
  pageSize: number;
  total: number;
  count: string; // already translated: "30 contacts"
  path: string;
  params: Record<string, string | null>; // what the links must keep
}) {
  const t = await getTranslations("App.pager");
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const hrefFor = (target: number) => {
    const kept = new URLSearchParams();
    for (const [key, value] of Object.entries(params))
      if (value) kept.set(key, value);
    if (target > 1) kept.set("page", String(target));
    const text = kept.toString();
    return text ? `${path}?${text}` : path;
  };
  const link = buttonVariants({ variant: "outline", size: "sm" });

  return (
    <nav
      aria-label={t("label")}
      className="flex flex-wrap items-center justify-between gap-2 text-sm"
    >
      <p className="text-muted-foreground">
        {count} · {t("pageOf", { page, pages })}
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
