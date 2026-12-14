import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { OpeningBalanceForm } from "@/components/contacts/opening-balance-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import type { ContactType } from "@/lib/contacts/contact-repository";
import type { OpeningDirection } from "@/lib/contacts/ledger/opening-form";
import { SupabaseContactLedgerRepository } from "@/lib/contacts/ledger/supabase-contact-ledger-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { can } from "@/lib/permissions";
import { moneyDecimals, toMoneyInput } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/server";

// The usual way round. Someone who is both: you must say.
const usual: Record<ContactType, OpeningDirection | null> = {
  customer: "theyOwe",
  supplier: "weOwe",
  both: null,
};

// Set or fix a contact's opening balance (T-CON-4). Owners and managers.
export default async function OpeningBalancePage({
  params,
}: PageProps<"/app/contacts/[id]/opening-balance">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.openingBalance"))
    return <NotAllowed />;

  const { id } = await params;
  const { shop } = membership;
  const supabase = await createClient();
  const contact = await new SupabaseContactRepository(supabase).get(
    shop.id,
    id,
  );
  if (!contact) notFound();
  const { opening } = await new SupabaseContactLedgerRepository(
    supabase,
  ).balance(shop.id, contact.id);

  const t = await getTranslations("Contacts.opening");
  const decimals = moneyDecimals(shop.currency);
  return (
    <Page size="form">
      <PageHeader
        title={t(opening === null ? "setTitle" : "fixTitle")}
        description={
          <>
            <p className="font-medium text-foreground">
              <bdi className="wrap-anywhere">{contact.name}</bdi>
            </p>
            <p className="text-sm">
              {t(opening === null ? "setHint" : "fixHint")}
            </p>
          </>
        }
      />
      <OpeningBalanceForm
        contactId={contact.id}
        shopId={shop.id}
        direction={
          opening ? (opening > 0 ? "theyOwe" : "weOwe") : usual[contact.type]
        }
        amount={
          opening === null ? "" : toMoneyInput(Math.abs(opening), decimals)
        }
        before={opening}
        decimals={decimals}
      />
    </Page>
  );
}
