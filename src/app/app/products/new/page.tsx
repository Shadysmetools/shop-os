import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { ProductForm } from "@/components/products/product-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { looksLikeBarcode } from "@/lib/products/product-service";
import { SupabaseCategoryRepository } from "@/lib/products/supabase-category-repository";
import { createClient } from "@/lib/supabase/server";

// Add a product (T-INV-2). Owners and managers only (PRD 01 Roles).
// T-INV-7: ?barcode= (from "Create product with this barcode") fills in
// the barcode. Anything that isn't a barcode is ignored.
export default async function NewProductPage({
  searchParams,
}: PageProps<"/app/products/new">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Products.form");
  const categories = await new SupabaseCategoryRepository(
    await createClient(),
  ).list(membership.shop.id);

  const { barcode } = await searchParams;
  const initialBarcode =
    typeof barcode === "string" && looksLikeBarcode(barcode)
      ? barcode.trim()
      : undefined;

  return (
    <Page size="form">
      <PageHeader title={t("addTitle")} />
      <ProductForm
        categories={categories}
        decimals={moneyDecimals(membership.shop.currency)}
        shopId={membership.shop.id}
        initialBarcode={initialBarcode}
      />
    </Page>
  );
}
