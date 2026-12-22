import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { PurchaseOrderForm } from "@/components/purchasing/purchase-order-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";

// A new purchase order (T-PUR-1). Owners and managers.
export default async function NewPurchaseOrderPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Purchases.form");
  return (
    <Page size="form">
      <PageHeader title={t("newTitle")} />
      <PurchaseOrderForm
        shopId={membership.shop.id}
        currency={membership.shop.currency}
        locale={(await getLocale()) === "en" ? "en" : "ar"}
      />
    </Page>
  );
}
