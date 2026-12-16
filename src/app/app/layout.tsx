import { getTranslations } from "next-intl/server";

import { AppNav } from "@/components/app/app-nav";
import { Container } from "@/components/app/container";
import { NoOpenShop } from "@/components/app/no-open-shop";
import { HeaderShopProvider } from "@/components/app/same-shop";
import { ShopLogo } from "@/components/app/shop-logo";
import { ShopSwitcher } from "@/components/app/shop-switcher";
import { TabBar } from "@/components/app/tab-bar";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { getMyMembership, getMyMemberships, requireUser } from "@/lib/auth";
import { logOutAction } from "@/lib/auth-actions";
import { can } from "@/lib/permissions";
import { pendingApprovalsCount } from "@/lib/sales/pending-count";
import { SupabaseStockAlertRepository } from "@/lib/stock/supabase-stock-alert-repository";
import { signedLogoUrl } from "@/lib/shop/logo-url";
import { createClient } from "@/lib/supabase/server";

// Everything under /app needs a logged-in user. The proxy already redirects,
// but this check is the one that counts (Data Access Layer), and RLS decides
// which shop rows come back.
export default async function AppLayout({ children }: LayoutProps<"/app">) {
  await requireUser();
  // All my shops, and the OPEN one (T-ACC-15): null with no shop, or with
  // 2+ shops and no choice yet.
  const memberships = await getMyMemberships();
  const membership = await getMyMembership();
  const shop = membership?.shop;
  const t = await getTranslations("App");
  const [lowStockCount, approvalsCount] = await Promise.all([
    shop && can(membership.role, "products.manage")
      ? countLowStock(shop.id)
      : 0,
    pendingApprovalsCount(),
  ]);

  return (
    <>
      <header className="border-b bg-card print:hidden">
        <Container className="flex items-center justify-between gap-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:flex-nowrap">
            {shop && (
              <ShopLogo
                name={shop.name}
                url={await signedLogoUrl(shop.logo_url)}
              />
            )}
            {shop && memberships.length > 1 ? (
              <>
                {/* Phone (T-UX-3): a <select> cuts a long name, so the name
                    is shown whole on its own, the switcher on the next
                    line. From md up the switcher alone, as before. */}
                <p className="min-w-0 flex-1 font-semibold break-words md:hidden">
                  {shop.name}
                </p>
                <div className="w-full min-w-0 md:w-auto">
                  <ShopSwitcher memberships={memberships} currentId={shop.id} />
                </div>
              </>
            ) : (
              // On a phone the name gets the whole row and wraps (T-UX-3);
              // from md up it shares the row with the buttons. With 2+ shops
              // and none picked yet, it says so (not "No shop yet").
              <p className="font-semibold break-words md:truncate">
                {shop?.name ??
                  (memberships.length > 1
                    ? t("manyShops", { count: memberships.length })
                    : t("noShop"))}
              </p>
            )}
          </div>
          {/* On a phone these live on the More page (T-UX-3). Without a
              shop there is no tab bar, so they stay. */}
          <div
            className={
              membership
                ? "hidden items-center gap-2 md:flex"
                : "flex items-center gap-2"
            }
          >
            <LanguageSwitcher />
            <form action={logOutAction}>
              <Button type="submit" variant="outline" size="sm">
                {t("logOut")}
              </Button>
            </form>
          </div>
        </Container>
      </header>
      {/* No open shop: no menu, and the same page on every /app address
          instead of empty pages (NoOpenShop). */}
      {membership && (
        <>
          <AppNav
            role={membership.role}
            lowStockCount={lowStockCount}
            approvalsCount={approvalsCount}
          />
          <TabBar
            role={membership.role}
            lowStockCount={lowStockCount}
            approvalsCount={approvalsCount}
          />
        </>
      )}
      {/* On a phone, room at the bottom so the tab bar never covers the
          end of the page. */}
      <Container
        className={
          membership
            ? "flex flex-1 flex-col pt-4 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pt-6 md:pb-6 print:p-0"
            : "flex flex-1 flex-col py-4 sm:py-6"
        }
      >
        <main className="flex flex-1 flex-col">
          <HeaderShopProvider shopId={shop?.id ?? null}>
            {membership ? children : <NoOpenShop memberships={memberships} />}
          </HeaderShopProvider>
        </main>
      </Container>
    </>
  );
}

// The badge on "Low stock" (T-INV-4). Every /app page shows the menu, so a
// failure here is logged and hides the badge; it never breaks the page.
async function countLowStock(shopId: string): Promise<number> {
  try {
    return await new SupabaseStockAlertRepository(
      await createClient(),
    ).countOpen(shopId);
  } catch (error) {
    console.error("low-stock badge failed", error);
    return 0;
  }
}
