import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Chip, PageHeader } from "@/components/app/page-layout";
import { Pager } from "@/components/app/pager";
import { ContactSearchBox } from "@/components/contacts/contact-search-box";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { displayPhone } from "@/lib/contacts/normalize-phone";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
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
// tab, the search (T-CON-3) and the page are in the address (?type=&q=&page=). Someone who is both
// shows under both tabs.
export default async function ContactsPage({
  searchParams,
}: PageProps<"/app/contacts">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Contacts");
  const { type, q, page } = contactSearchSchema.parse(await searchParams);
  const { items, total } = await new SupabaseContactRepository(
    await createClient(),
  ).search(membership.shop.id, {
    type,
    query: q,
    page,
    pageSize: CONTACT_PAGE_SIZE,
  });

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
        {tabs.map((tab) => (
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
          {t("list.noMatches")}{" "}
          <Link
            href={listHref(type, "")}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("list.clear")}
          </Link>
        </p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">{t("list.noneHere")}</p>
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
              <Chip className="shrink-0">{t(`types.${contact.type}`)}</Chip>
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
