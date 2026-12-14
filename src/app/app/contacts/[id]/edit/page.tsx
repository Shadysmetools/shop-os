import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { ContactForm } from "@/components/contacts/contact-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/server";

// Edit a contact (T-CON-2). Every role; only an owner or manager sees the
// credit limit box. Another shop's contact, or a made-up id: not found.
export default async function EditContactPage({
  params,
}: PageProps<"/app/contacts/[id]/edit">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.manage"))
    return <NotAllowed />;

  const { id } = await params;
  const contact = await new SupabaseContactRepository(await createClient()).get(
    membership.shop.id,
    id,
  );
  if (!contact) notFound();

  const t = await getTranslations("Contacts.form");
  return (
    <Page size="form">
      <PageHeader title={t("editTitle")} />
      <ContactForm
        contact={contact}
        canSetLimit={can(membership.role, "contacts.creditLimit")}
        decimals={moneyDecimals(membership.shop.currency)}
        shopId={membership.shop.id}
      />
    </Page>
  );
}
