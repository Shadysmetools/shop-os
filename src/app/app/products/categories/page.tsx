import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { NotAllowed } from "@/components/app/not-allowed";
import { CategoryForm } from "@/components/products/category-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { SupabaseCategoryRepository } from "@/lib/products/supabase-category-repository";
import { createClient } from "@/lib/supabase/server";

// Categories (T-INV-2, PRD 02 INV-2): the shop's list, and a form to add
// one. Owners and managers, like adding products.
export default async function CategoriesPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Products.categories");
  const categories = await new SupabaseCategoryRepository(
    await createClient(),
  ).list(membership.shop.id);

  return (
    <div className="flex max-w-md flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("intro")}</p>
      </div>

      <CategoryForm shopId={membership.shop.id} />

      {categories.length ? (
        <ul aria-label={t("title")} className="flex flex-col divide-y border-y">
          {categories.map((c) => (
            <li key={c.id} dir="auto" className="py-2 text-start">
              {c.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t("empty")}</p>
      )}

      <Link
        href="/app/products"
        className="text-sm underline underline-offset-4"
      >
        {t("back")}
      </Link>
    </div>
  );
}
