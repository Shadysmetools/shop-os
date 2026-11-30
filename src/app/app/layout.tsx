import { getTranslations } from "next-intl/server";

import { AppNav } from "@/components/app/app-nav";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { logOutAction } from "@/lib/auth-actions";

// Everything under /app needs a logged-in user. The proxy already redirects,
// but this check is the one that counts (Data Access Layer), and RLS decides
// which shop rows come back.
export default async function AppLayout({ children }: LayoutProps<"/app">) {
  await requireUser();
  const membership = await getMyMembership();
  const shop = membership?.shop;
  const t = await getTranslations("App");

  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b p-4">
        <p className="truncate font-semibold">{shop?.name ?? t("noShop")}</p>
        <div className="flex items-center gap-2">
          <LanguageSwitcher />
          <form action={logOutAction}>
            <Button type="submit" variant="outline" size="sm">
              {t("logOut")}
            </Button>
          </form>
        </div>
      </header>
      <AppNav role={membership?.role} />
      <main className="flex flex-1 flex-col p-4">{children}</main>
    </>
  );
}
