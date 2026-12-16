import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { QuotationForm } from "@/components/sales/quotation-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";

// A new quotation (T-SAL-1). Every role.
export default async function NewQuotationPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const t = await getTranslations("Sales.form");
  return (
    <Page size="form">
      <PageHeader title={t("newTitle")} />
      <QuotationForm
        shopId={membership.shop.id}
        role={membership.role}
        currency={membership.shop.currency}
        locale={(await getLocale()) === "en" ? "en" : "ar"}
      />
    </Page>
  );
}
