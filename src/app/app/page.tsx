import { getLocale, getTranslations } from "next-intl/server";

import { HomeCardsView } from "@/components/home/home-cards";
import { getMyMembership, requireUser } from "@/lib/auth";
import { homeCards } from "@/lib/home/home-cards";
import { SupabaseShopSummaryRepository } from "@/lib/home/supabase-shop-summary-repository";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

// Home (T-UX-2): "how is my shop today?". The numbers come from one SQL
// function (shop_home_summary). Sales cards come with the sales tickets.
export default async function AppHome() {
  const user = await requireUser();
  const membership = await getMyMembership();
  const t = await getTranslations("Dashboard");
  if (!membership) return <h1 className="text-2xl font-bold">{t("noShop")}</h1>;

  const locale = (await getLocale()) as "ar" | "en";
  const { shop, role } = membership;
  const summary = await new SupabaseShopSummaryRepository(
    await createClient(),
  ).summary(shop.id);
  // First name only: "Ahmed Salem" -> "Ahmed".
  const fullName = (
    user.user_metadata?.full_name as string | undefined
  )?.trim();
  const name = fullName?.split(/\s+/)[0] || user.email?.split("@")[0] || "";

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("greeting", { name })}</h1>
      <HomeCardsView
        cards={homeCards(summary, role)}
        canAdd={can(role, "products.manage")}
        currency={shop.currency}
        locale={locale}
      />
    </div>
  );
}
