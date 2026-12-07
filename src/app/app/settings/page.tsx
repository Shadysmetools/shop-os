import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { SettingsForm } from "@/components/settings/settings-form";
import { getMyMembership, requireUser, userCan } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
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

  // The bucket is private: a signed link that works for 10 minutes.
  let logoUrl: string | null = null;
  if (shop.logo_url) {
    const { data } = await supabase.storage
      .from("shop-logos")
      .createSignedUrl(shop.logo_url, 600);
    logoUrl = data?.signedUrl ?? null;
  }

  return (
    <div className="flex max-w-md flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("title")}</h1>

      {logoUrl && (
        // A signed Storage link: next/image would need the Supabase host
        // configured for each environment, and logos are already small.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt={t("logo")}
          className="size-20 rounded-lg border object-contain"
        />
      )}

      <p className="text-sm text-muted-foreground">
        {t("samplePrice", { price: formatMoney(1250, shop.currency, locale) })}
      </p>

      <SettingsForm shop={shop} />
    </div>
  );
}
