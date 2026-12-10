import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { ProductForm } from "@/components/products/product-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { SupabaseCategoryRepository } from "@/lib/products/supabase-category-repository";
import { createClient } from "@/lib/supabase/server";

// Add a product (T-INV-2). Owners and managers only (PRD 01 Roles).
export default async function NewProductPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Products.form");
  const categories = await new SupabaseCategoryRepository(
    await createClient(),
  ).list(membership.shop.id);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("addTitle")}</h1>
      <ProductForm
        categories={categories}
        decimals={moneyDecimals(membership.shop.currency)}
        shopId={membership.shop.id}
      />
    </div>
  );
}
