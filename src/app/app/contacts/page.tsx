import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Chip, PageHeader } from "@/components/app/page-layout";
import { Pager } from "@/components/app/pager";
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

// Customers and suppliers (T-CON-2, PRD 03 "Contacts list"). Every role. The
// tab and the page are in the address (?type=&page=). Someone who is both
// shows under both tabs.
export default async function ContactsPage({
  searchParams,
}: PageProps<"/app/contacts">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "contacts.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Contacts");
  const { type, page } = contactSearchSchema.parse(await searchParams);
  const { items, total } = await new SupabaseContactRepository(
    await createClient(),
  ).search(membership.shop.id, { type, page, pageSize: CONTACT_PAGE_SIZE });

  // An old link past the end: go to the last page.
  if (items.length === 0 && total > 0) {
    const query = new URLSearchParams();
    if (type) query.set("type", type);
    const last = Math.ceil(total / CONTACT_PAGE_SIZE);
    if (last > 1) query.set("page", String(last));
    redirect(query.size ? `/app/contacts?${query}` : "/app/contacts");
  }

  // Nobody yet: one clear step, no tabs.
  if (total === 0 && type === null)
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
            href={tab.type ? `/app/contacts?type=${tab.type}` : "/app/contacts"}
            aria-current={tab.type === type ? "page" : undefined}
            className={buttonVariants({
              variant: tab.type === type ? "default" : "outline",
            })}
          >
            {t(`list.tabs.${tab.label}`)}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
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
        params={{ type }}
      />
    </Page>
  );
}
