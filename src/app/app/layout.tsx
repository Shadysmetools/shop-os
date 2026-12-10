import { getTranslations } from "next-intl/server";

import { AppNav } from "@/components/app/app-nav";
import { Container } from "@/components/app/container";
import { NoShop } from "@/components/app/no-shop";
import { ShopLogo } from "@/components/app/shop-logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { logOutAction } from "@/lib/auth-actions";
import { can } from "@/lib/permissions";
import { SupabaseStockAlertRepository } from "@/lib/stock/supabase-stock-alert-repository";
import { signedLogoUrl } from "@/lib/shop/logo-url";
import { createClient } from "@/lib/supabase/server";

// Everything under /app needs a logged-in user. The proxy already redirects,
// but this check is the one that counts (Data Access Layer), and RLS decides
// which shop rows come back.
export default async function AppLayout({ children }: LayoutProps<"/app">) {
  await requireUser();
  const membership = await getMyMembership();
  const shop = membership?.shop;
  const t = await getTranslations("App");
  const lowStockCount =
    shop && can(membership.role, "products.manage")
      ? await countLowStock(shop.id)
      : 0;

  return (
    <>
      <header className="border-b bg-card">
        <Container className="flex items-center justify-between gap-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            {shop && (
              <ShopLogo
                name={shop.name}
                url={await signedLogoUrl(shop.logo_url)}
              />
            )}
            <p className="truncate font-semibold">
              {shop?.name ?? t("noShop")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <form action={logOutAction}>
              <Button type="submit" variant="outline" size="sm">
                {t("logOut")}
              </Button>
            </form>
          </div>
        </Container>
      </header>
      {/* No shop (an owner removed you, T-ACC-14): no menu, and the same
          friendly page on every /app address instead of empty pages. */}
      {membership && (
        <AppNav role={membership.role} lowStockCount={lowStockCount} />
      )}
      <Container className="flex flex-1 flex-col py-4 sm:py-6">
        <main className="flex flex-1 flex-col">
          {membership ? children : <NoShop />}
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
