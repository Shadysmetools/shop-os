import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { QuickSale } from "@/components/sales/quick-sale";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";

// The quick sale at the counter (T-SAL-3, PRD 04). Every role.
export default async function QuickSalePage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const t = await getTranslations("Sales.quick");
  return (
    <Page>
      <PageHeader title={t("title")} />
      <QuickSale
        shopId={membership.shop.id}
        role={membership.role}
        currency={membership.shop.currency}
        locale={(await getLocale()) === "en" ? "en" : "ar"}
        canGoOverLimit={can(membership.role, "contacts.creditLimit")}
      />
    </Page>
  );
}
