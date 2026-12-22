import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { ProductForm } from "@/components/products/product-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { ProductService } from "@/lib/products/product-service";
import { SupabaseCategoryRepository } from "@/lib/products/supabase-category-repository";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { supplierChoices } from "@/lib/purchasing/supplier-choices";
import { createClient } from "@/lib/supabase/server";

// Edit a product (T-INV-2). Owners and managers only. A product of another
// shop, or a made-up id, is "not found" (RLS hides other shops' rows).
export default async function EditProductPage({
  params,
}: PageProps<"/app/products/[id]/edit">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const { id } = await params;
  const supabase = await createClient();
  const shopId = membership.shop.id;
  const [product, categories, contacts] = await Promise.all([
    new ProductService(new SupabaseProductRepository(supabase)).get(shopId, id),
    new SupabaseCategoryRepository(supabase).list(shopId),
    new SupabaseContactRepository(supabase).list(shopId, {
      includeArchived: true, // the product's own may be archived
    }),
  ]);
  if (!product) notFound();

  const t = await getTranslations("Products.form");
  return (
    <Page size="form">
      <PageHeader title={t("editTitle")} />
      <ProductForm
        product={product}
        categories={categories}
        suppliers={supplierChoices(contacts, product.defaultSupplierId)}
        decimals={moneyDecimals(membership.shop.currency)}
        shopId={membership.shop.id}
      />
    </Page>
  );
}
