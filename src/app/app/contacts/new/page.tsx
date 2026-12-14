import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { ContactForm } from "@/components/contacts/contact-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { contactSearchSchema } from "@/lib/validation/contacts";

// Add a contact (T-CON-2). Every role. ?type=supplier (from the Suppliers
// tab) picks the type first.
export default async function NewContactPage({
  searchParams,
}: PageProps<"/app/contacts/new">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Contacts.form");
  const { type } = contactSearchSchema.parse(await searchParams);
  return (
    <Page size="form">
      <PageHeader title={t("addTitle")} />
      <ContactForm
        initialType={type === "supplier" ? "supplier" : "customer"}
        canSetLimit={can(membership.role, "contacts.creditLimit")}
        decimals={moneyDecimals(membership.shop.currency)}
        shopId={membership.shop.id}
      />
    </Page>
  );
}
