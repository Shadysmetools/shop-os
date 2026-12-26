import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { cardClass, PageHeader, Section } from "@/components/app/page-layout";
import { ContactNotes } from "@/components/contacts/contact-notes";
import { ContactStatement } from "@/components/contacts/contact-statement";
import {
  SupplierBills,
  SupplierPayments,
} from "@/components/purchasing/supplier-records";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { displayPhone, hasWhatsApp } from "@/lib/contacts/normalize-phone";
import { SupabaseContactLedgerRepository } from "@/lib/contacts/ledger/supabase-contact-ledger-repository";
import { SupabaseContactNoteRepository } from "@/lib/contacts/notes/supabase-contact-note-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { formatMoney } from "@/lib/format-money";
import { can } from "@/lib/permissions";
import { overCreditLimitBy } from "@/lib/pricing";
import { SupabaseSupplierAccounts } from "@/lib/purchasing/supplier-accounts";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import {
  notesShownParam,
  supplierTabParam,
  supplierTabs,
} from "@/lib/validation/contacts";

// A contact's page (T-CON-2, PRD 03 "Contact detail"). Every role. Only what
// was filled in is shown. Then the balance (T-CON-4), the
// notes (T-CON-5) and the statement: notes first, because a long statement
// would push them out of sight. A supplier's page also has their bills and
// our payments, as tabs beside the statement (T-PUR-4). Another shop's contact, or a made-up id, is "not found" (RLS hides other shops' rows).
const STATEMENT_LIMIT = 50;

export default async function ContactPage({
  params,
  searchParams,
}: PageProps<"/app/contacts/[id]">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.manage"))
    return <NotAllowed />;

  const { id } = await params;
  const query = await searchParams;
  const notesShown = notesShownParam.parse(query.notes);
  const { shop, role } = membership;
  const supabase = await createClient();
  const contact = await new SupabaseContactRepository(supabase).get(
    shop.id,
    id,
  );
  if (!contact) notFound();
  // Bills are costs: owners and managers (T-INV-8).
  const isMySupplier =
    contact.type !== "customer" && can(role, "products.manage");
  const tab = isMySupplier ? supplierTabParam.parse(query.tab) : "statement";
  const ledger = new SupabaseContactLedgerRepository(supabase);
  const accounts = new SupabaseSupplierAccounts(supabase);
  const [{ balance, opening }, entries, bills, payments, { notes, more }] =
    await Promise.all([
      ledger.balance(shop.id, contact.id),
      tab === "statement"
        ? ledger.statement(shop.id, contact.id, STATEMENT_LIMIT)
        : [],
      tab === "bills" ? accounts.bills(shop.id, contact.id) : [],
      tab === "payments" ? accounts.payments(shop.id, contact.id) : [],
      new SupabaseContactNoteRepository(supabase).list(
        shop.id,
        contact.id,
        notesShown,
      ),
    ]);
  // 0 = no sale now, just what they owe.
  const overLimit = overCreditLimitBy(balance, 0, contact.creditLimit);

  const t = await getTranslations("Contacts");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);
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
      contact.creditLimit === null ? null : money(contact.creditLimit),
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

      <section
        aria-labelledby="balance"
        className={cn(cardClass, "flex flex-col items-start gap-1")}
      >
        <h2 id="balance" className="text-sm text-muted-foreground">
          {t("balance.title")}
        </h2>
        {balance === 0 ? (
          <p className="text-2xl font-bold">{t("balance.nothing")}</p>
        ) : (
          <>
            <p className="font-semibold">
              {t(balance > 0 ? "balance.theyOwe" : "balance.weOwe")}
            </p>
            <p className="text-3xl font-bold tabular-nums">
              <bdi>{money(Math.abs(balance))}</bdi>
            </p>
          </>
        )}
        {overLimit > 0 && (
          <p className="text-sm font-medium text-destructive">
            {t("balance.overLimit", { amount: money(overLimit) })}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {isMySupplier && balance < 0 && (
            <Link
              href={`/app/contacts/${contact.id}/pay`}
              className={buttonVariants()}
            >
              {t("pay.title")}
            </Link>
          )}
          {can(role, "contacts.openingBalance") && (
            <Link
              href={`/app/contacts/${contact.id}/opening-balance`}
              className={buttonVariants({ variant: "outline" })}
            >
              {t(opening === null ? "opening.setTitle" : "opening.fixTitle")}
            </Link>
          )}
        </div>
      </section>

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

      <Section title={t("notes.title")} titleId="notes">
        <ContactNotes
          notes={notes}
          more={more}
          shown={notesShown}
          shopId={shop.id}
          contactId={contact.id}
          canDeleteAny={can(role, "contacts.deleteAnyNote")}
          locale={locale}
        />
      </Section>

      {isMySupplier && (
        <nav aria-label={t("detail.tabs")} className="flex flex-wrap gap-2">
          {supplierTabs.map((name) => (
            <Link
              key={name}
              href={`/app/contacts/${contact.id}?tab=${name}`}
              scroll={false}
              aria-current={name === tab ? "page" : undefined}
              className={buttonVariants({
                variant: name === tab ? "default" : "outline",
              })}
            >
              {t(`${name}.title`)}
            </Link>
          ))}
        </nav>
      )}
      <Section title={t(`${tab}.title`)} titleId="statement">
        {tab === "bills" ? (
          <SupplierBills
            bills={bills}
            currency={shop.currency}
            locale={locale}
          />
        ) : tab === "payments" ? (
          <SupplierPayments
            payments={payments}
            currency={shop.currency}
            locale={locale}
          />
        ) : (
          <ContactStatement
            entries={entries}
            limit={STATEMENT_LIMIT}
            currency={shop.currency}
            locale={locale}
          />
        )}
      </Section>
    </Page>
  );
}
