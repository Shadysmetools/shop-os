import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { Page } from "@/components/app/page";
import { Card, PageHeader } from "@/components/app/page-layout";
import { ShopLogo } from "@/components/app/shop-logo";
import { NotAllowed } from "@/components/app/not-allowed";
import { SettingsForm } from "@/components/settings/settings-form";
import { getMyMembership, requireUser, userCan } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
import { signedLogoUrl } from "@/lib/shop/logo-url";
import { createClient } from "@/lib/supabase/server";

// Shop settings (T-ACC-7). Owner only (PRD 01 Roles: "Shop settings").
export default async function SettingsPage() {
  await requireUser();
  if (!(await userCan("settings.manage"))) return <NotAllowed />;
  const t = await getTranslations("Settings");
  const locale = (await getLocale()) as "ar" | "en";
  const membership = (await getMyMembership())!;

  // Read through RLS: phone and address aren't in the membership query.
  const supabase = await createClient();
  const { data: shop } = await supabase
    .from("shops")
    .select("name, currency, language, phone, address, logo_url")
    .eq("id", membership.shop.id)
    .single();
  if (!shop) return null;

  const logoUrl = await signedLogoUrl(shop.logo_url);

  return (
    <Page size="form">
      <PageHeader title={t("title")} />

      <ShopLogo
        name={shop.name}
        url={logoUrl}
        alt={t("logo")}
        className="size-20 text-3xl"
      />

      <p className="text-sm text-muted-foreground">
        {t("samplePrice", { price: formatMoney(1250, shop.currency, locale) })}
      </p>

      <Card>
        <SettingsForm shop={shop} shopId={membership.shop.id} />
      </Card>

      {/* T-AI-2 */}
      <Link
        href="/app/settings/telegram"
        className="flex flex-col gap-1 rounded-xl border bg-card p-4 shadow-sm hover:bg-accent sm:p-6"
      >
        <span className="font-medium">{t("telegram.title")}</span>
        <span className="text-sm text-muted-foreground">
          {t("telegram.hint")}
        </span>
      </Link>
    </Page>
  );
}
