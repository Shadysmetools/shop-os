import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { cardClass, PageHeader } from "@/components/app/page-layout";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { displayPhone, hasWhatsApp } from "@/lib/contacts/normalize-phone";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { formatMoney } from "@/lib/format-money";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

// A contact's page (T-CON-2, PRD 03 "Contact detail"). Every role. Only what
// was filled in is shown. The balance (T-CON-4) and the notes (T-CON-5) get
// their own sections here when their tables exist. Another shop's contact,
// or a made-up id, is "not found" (RLS hides other shops' rows).
export default async function ContactPage({
  params,
}: PageProps<"/app/contacts/[id]">) {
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

  const t = await getTranslations("Contacts");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const rows: [string, ReactNode][] = [
    [
      t("form.phone"),
      <bdi key="phone" dir="ltr">
        {displayPhone(contact.phone)}
      </bdi>,
    ],
    [t("form.type"), t(`types.${contact.type}`)],
    [t("form.email"), contact.email],
    [t("form.address"), contact.address],
    [t("form.taxId"), contact.taxId],
    [
      t("form.creditLimit"),
      contact.creditLimit === null
        ? null
        : formatMoney(contact.creditLimit, membership.shop.currency, locale),
    ],
  ];

  return (
    <Page size="wide">
      <PageHeader
        back={
          <Link
            href="/app/contacts"
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("detail.back")}
          </Link>
        }
        title={<bdi className="wrap-anywhere">{contact.name}</bdi>}
        actions={
          <Link
            href={`/app/contacts/${contact.id}/edit`}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("detail.edit")}
          </Link>
        }
      />

      <section className={cn(cardClass, "space-y-4")}>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {rows.map(
            ([label, value]) =>
              value && (
                <div key={label}>
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="font-medium wrap-anywhere">
                    {typeof value === "string" ? <bdi>{value}</bdi> : value}
                  </dd>
                </div>
              ),
          )}
        </dl>
        <div className="flex flex-wrap gap-2">
          <a href={`tel:${contact.phone}`} className={buttonVariants()}>
            {t("detail.call")}
          </a>
          {hasWhatsApp(contact.phone) && (
            <a
              href={`https://wa.me/${contact.phone.slice(1)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("detail.whatsApp")}
            </a>
          )}
        </div>
      </section>
    </Page>
  );
}
