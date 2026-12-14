import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Card, PageHeader } from "@/components/app/page-layout";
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
    <Page size="form">
      <PageHeader title={t("title")} description={t("intro")} />

      <Card>
        <CategoryForm shopId={membership.shop.id} />
      </Card>

      {categories.length ? (
        <ul
          aria-label={t("title")}
          className="flex flex-col divide-y rounded-xl border bg-card px-4"
        >
          {categories.map((c) => (
            <li key={c.id} dir="auto" className="py-3 text-start">
              {c.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t("empty")}</p>
      )}

      <Link
        href="/app/products"
        className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
      >
        {t("back")}
      </Link>
    </Page>
  );
}
