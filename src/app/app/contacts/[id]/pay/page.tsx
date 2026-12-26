import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { SupplierPaymentForm } from "@/components/purchasing/supplier-payment-form";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { SupabaseContactLedgerRepository } from "@/lib/contacts/ledger/supabase-contact-ledger-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { formatMoney } from "@/lib/format-money";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/server";

// Pay a supplier (T-PUR-4, PRD 05 PUR-5): all or a part of what we owe them.
// Owners and managers.
export default async function PaySupplierPage({
  params,
}: PageProps<"/app/contacts/[id]/pay">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const { id } = await params;
  const { shop } = membership;
  const supabase = await createClient();
  const contact = await new SupabaseContactRepository(supabase).get(
    shop.id,
    id,
  );
  if (!contact || contact.type === "customer") notFound();
  const { balance } = await new SupabaseContactLedgerRepository(
    supabase,
  ).balance(shop.id, contact.id);

  const t = await getTranslations("Contacts");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  return (
    <Page size="form">
      <PageHeader
        title={t("pay.title")}
        description={
          <>
            <p className="font-medium text-foreground">
              <bdi className="wrap-anywhere">{contact.name}</bdi>
            </p>
            {balance < 0 && (
              <p>
                {t("balance.weOwe")}{" "}
                <bdi className="font-semibold text-foreground tabular-nums">
                  {formatMoney(-balance, shop.currency, locale)}
                </bdi>
              </p>
            )}
          </>
        }
      />
      {balance < 0 ? (
        <SupplierPaymentForm
          supplierId={contact.id}
          shopId={shop.id}
          owed={-balance}
          decimals={moneyDecimals(shop.currency)}
        />
      ) : (
        <>
          <p>{t("pay.nothing")}</p>
          <Link
            href={`/app/contacts/${contact.id}`}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("form.cancel")}
          </Link>
        </>
      )}
    </Page>
  );
}
