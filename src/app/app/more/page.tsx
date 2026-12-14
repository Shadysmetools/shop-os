import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { logOutAction } from "@/lib/auth-actions";
import { moreLinks } from "@/lib/navigation";

// T-UX-3: "More" on the phone tab bar. The pages without a tab of their
// own (Sales, Contacts, Staff, Settings: by role), the language switch and Log out, which
// left the phone header so the shop name fits.
export default async function MorePage() {
  await requireUser();
  const membership = await getMyMembership();
  const t = await getTranslations("App");
  const links = moreLinks(membership?.role);

  return (
    <Page size="narrow">
      <PageHeader title={t("morePage.title")} />
      {links.length > 0 && (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="flex min-h-12 items-center px-4 hover:bg-muted"
              >
                {t(`nav.${link.label}`)}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <section className="space-y-3">
        <h2 className="text-sm text-muted-foreground">
          {t("morePage.language")}
        </h2>
        <LanguageSwitcher />
      </section>
      <form action={logOutAction}>
        <Button type="submit" variant="outline">
          {t("logOut")}
        </Button>
      </form>
    </Page>
  );
}
