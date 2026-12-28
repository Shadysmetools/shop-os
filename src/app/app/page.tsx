import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { getLocale, getTranslations } from "next-intl/server";

import { DashboardView } from "@/components/home/dashboard";
import { HomeCardsView } from "@/components/home/home-cards";
import { NoOpenShop } from "@/components/app/no-open-shop";
import { getMyMembership, getMyMemberships, requireUser } from "@/lib/auth";
import { homeCards } from "@/lib/home/home-cards";
import { SupabaseShopSummaryRepository } from "@/lib/home/supabase-shop-summary-repository";
import { can } from "@/lib/permissions";
import { loadDashboard } from "@/lib/reports/dashboard";
import { shopToday } from "@/lib/reports/report-dates";
import { SupabaseReportsRepository } from "@/lib/reports/supabase-reports-repository";
import { createClient } from "@/lib/supabase/server";

// Home (T-UX-2): "how is my shop today?". The numbers come from one SQL
// function (shop_home_summary). T-REP-2: an owner or manager also gets the
// dashboard (today's sales, profit, top products, who owes, 7 days), from
// the report functions, all asked for at once. T-REP-3 (D4): a cashier gets
// their own ("My sales today"): the functions give them only their own
// sales and no profit, and who owes the shop is left out.
export default async function AppHome() {
  const user = await requireUser();
  const membership = await getMyMembership();
  const t = await getTranslations("Dashboard");
  // The layout normally shows this. But after a link click Next keeps the
  // old layout and fetches only this page: if I was removed from the open
  // shop meanwhile, the page itself must say what's next.
  if (!membership) return <NoOpenShop memberships={await getMyMemberships()} />;

  const locale = (await getLocale()) as "ar" | "en";
  const { shop, role } = membership;
  const supabase = await createClient();
  const [summary, dashboard] = await Promise.all([
    new SupabaseShopSummaryRepository(supabase).summary(shop.id),
    can(role, "sales.create")
      ? shopTimezone(supabase, shop.id).then((timezone) =>
          loadDashboard(
            new SupabaseReportsRepository(supabase),
            shop.id,
            shopToday(timezone),
            { mine: !can(role, "sales.viewAll") },
          ),
        )
      : null,
  ]);
  // First name only: "Ahmed Salem" -> "Ahmed".
  const fullName = (
    user.user_metadata?.full_name as string | undefined
  )?.trim();
  const name = fullName?.split(/\s+/)[0] || user.email?.split("@")[0] || "";

  return (
    <Page>
      <PageHeader title={t("greeting", { name })} />
      {/* A brand-new shop (no products) gets one first step, nothing else. */}
      {dashboard && summary.productCount > 0 && (
        <DashboardView
          data={dashboard}
          mine={!can(role, "sales.viewAll")}
          currency={shop.currency}
          locale={locale}
        />
      )}
      <HomeCardsView
        cards={homeCards(summary, role)}
        canAdd={can(role, "products.manage")}
        currency={shop.currency}
        locale={locale}
      />
    </Page>
  );
}

// The shop's time zone, read here and not with the membership: every page
// loads the membership, and during a release the app can run a minute before
// the database has this column. Then the home page of an owner or manager
// fails (the report functions aren't there either), not every page.
async function shopTimezone(
  supabase: Awaited<ReturnType<typeof createClient>>,
  shopId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("shops")
    .select("timezone")
    .eq("id", shopId)
    .single();
  if (error) throw error;
  return data.timezone as string;
}
