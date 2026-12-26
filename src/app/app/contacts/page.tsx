import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Chip, PageHeader } from "@/components/app/page-layout";
import { Pager } from "@/components/app/pager";
import { ContactSearchBox } from "@/components/contacts/contact-search-box";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import type { ContactPage } from "@/lib/contacts/contact-repository";
import { displayPhone } from "@/lib/contacts/normalize-phone";
import { SupabaseContactLedgerRepository } from "@/lib/contacts/ledger/supabase-contact-ledger-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { formatMoney } from "@/lib/format-money";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import {
  CONTACT_PAGE_SIZE,
  contactSearchSchema,
} from "@/lib/validation/contacts";

const tabs = [
  { type: null, label: "all" },
  { type: "customer", label: "customers" },
  { type: "supplier", label: "suppliers" },
  { type: "owing", label: "owing" },
  { type: "owed", label: "owed" },
] as const;

// The list's address. The search stays when I change tab.
function listHref(type: string | null, q: string, page = 1) {
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  return params.size ? `/app/contacts?${params}` : "/app/contacts";
}

// Customers and suppliers (T-CON-2, PRD 03 "Contacts list"). Every role. The
// tab, the search (T-CON-3) and the page are in the address (?type=&q=&page=).
// Someone who is both shows under both tabs. Each row has the balance
// (T-CON-4); "Who owes me" lists only those who owe, the biggest debt first,
// and "Suppliers I owe" (T-PUR-4) the suppliers we owe.
export default async function ContactsPage({
  searchParams,
}: PageProps<"/app/contacts">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Contacts");
  const asked = contactSearchSchema.parse(await searchParams);
  const { q, page } = asked;
  // What we owe suppliers is for owners and managers (T-PUR-4).
  const canSeeOwed = can(membership.role, "products.manage");
  const type = asked.type === "owed" && !canSeeOwed ? null : asked.type;
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const { shop } = membership;
  const supabase = await createClient();
  const ledger = new SupabaseContactLedgerRepository(supabase);
  const search = { query: q, page, pageSize: CONTACT_PAGE_SIZE };
  const { items, total } =
    type === "owing" || type === "owed"
      ? await ledger[type](shop.id, search)
      : await withBalances(
          await new SupabaseContactRepository(supabase).search(shop.id, {
            ...search,
            type,
          }),
        );
  async function withBalances({ items, total }: ContactPage) {
    const balances = await ledger.balances(
      shop.id,
      items.map((contact) => contact.id),
    );
    return {
      items: items.map((contact) => ({
        ...contact,
        balance: balances.get(contact.id) ?? 0,
      })),
      total,
    };
  }

  // An old link past the end: go to the last page.
  if (items.length === 0 && total > 0)
    redirect(listHref(type, q, Math.ceil(total / CONTACT_PAGE_SIZE)));

  // Nobody yet: one clear step, no tabs.
  if (total === 0 && type === null && !q)
    return (
      <Page>
        <PageHeader
          title={t("list.emptyTitle")}
          description={t("list.emptyBody")}
        />
        <Link href="/app/contacts/new" className={buttonVariants()}>
          {t("list.addFirst")}
        </Link>
      </Page>
    );

  return (
    <Page size="wide">
      <PageHeader
        title={t("list.title")}
        actions={
          <Link
            href={
              type === "supplier"
                ? "/app/contacts/new?type=supplier"
                : "/app/contacts/new"
            }
            className={buttonVariants()}
          >
            {t("list.add")}
          </Link>
        }
      />

      <nav aria-label={t("list.tabsLabel")} className="flex flex-wrap gap-2">
        {tabs
          .filter((tab) => tab.type !== "owed" || canSeeOwed)
          .map((tab) => (
            <Link
              key={tab.label}
              href={listHref(tab.type, q)}
              aria-current={tab.type === type ? "page" : undefined}
              className={buttonVariants({
                variant: tab.type === type ? "default" : "outline",
              })}
            >
              {t(`list.tabs.${tab.label}`)}
            </Link>
          ))}
      </nav>

      <ContactSearchBox
        query={q}
        type={type}
        label={t("list.searchLabel")}
        searching={t("list.searching")}
      />
      {/* For screen readers: how many were found, after each search. */}
      <p role="status" className="sr-only">
        {q && t("list.count", { total })}
      </p>

      {items.length === 0 && q ? (
        <p className="text-muted-foreground">
          {t(
            type === "owing"
              ? "list.noDebtMatches"
              : type === "owed"
                ? "list.noOwedMatches"
                : "list.noMatches",
          )}{" "}
          <Link
            href={listHref(type, "")}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("list.clear")}
          </Link>
        </p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">
          {t(
            type === "owing"
              ? "list.nobodyOwes"
              : type === "owed"
                ? "list.oweNobody"
                : "list.noneHere",
          )}
        </p>
      ) : (
        <ul
          aria-label={t("list.title")}
          className="divide-y rounded-xl border bg-card shadow-sm"
        >
          {items.map((contact) => (
            // The whole row opens the contact.
            <li
              key={contact.id}
              className="relative flex items-center justify-between gap-3 px-4 py-3 focus-within:bg-primary-soft focus-within:ring-3 focus-within:ring-ring/50 hover:bg-primary-soft"
            >
              <div className="min-w-0">
                <Link
                  href={`/app/contacts/${contact.id}`}
                  className="font-semibold wrap-anywhere after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                >
                  <bdi>{contact.name}</bdi>
                </Link>
                <p className="text-sm text-muted-foreground">
                  <bdi dir="ltr">{displayPhone(contact.phone)}</bdi>
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {contact.balance !== 0 && (
                  <p className="text-end text-sm">
                    <span className="text-muted-foreground">
                      {t(contact.balance > 0 ? "list.theyOwe" : "list.weOwe")}
                    </span>{" "}
                    <bdi className="font-semibold tabular-nums">
                      {formatMoney(
                        Math.abs(contact.balance),
                        shop.currency,
                        locale,
                      )}
                    </bdi>
                  </p>
                )}
                <Chip>{t(`types.${contact.type}`)}</Chip>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Pager
        page={page}
        pageSize={CONTACT_PAGE_SIZE}
        total={total}
        count={t("list.count", { total })}
        path="/app/contacts"
        params={{ type, q }}
      />
    </Page>
  );
}
