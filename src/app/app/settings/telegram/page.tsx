import { getLocale, getTranslations } from "next-intl/server";

import { Page } from "@/components/app/page";
import { Card, PageHeader } from "@/components/app/page-layout";
import { NotAllowed } from "@/components/app/not-allowed";
import { TelegramLink } from "@/components/settings/telegram-link";
import { getMyMembership, requireUser, userCan } from "@/lib/auth";
import { shopTimezone } from "@/lib/reports/shop-timezone";
import { createClient } from "@/lib/supabase/server";

// T-AI-2: Settings → Telegram. Owner only (PRD 07: only owners link in v1).
// Shows my link (read through RLS: only my own, never the Telegram ids), or
// a button for a one-time code to send to the bot.
export default async function TelegramSettingsPage() {
  await requireUser();
  if (!(await userCan("settings.manage"))) return <NotAllowed />;
  const t = await getTranslations("TelegramSettings");
  const locale = await getLocale();
  const membership = (await getMyMembership())!;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("telegram_links")
    .select("telegram_username, linked_at")
    .eq("shop_id", membership.shop.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw new Error(`telegram_links: ${error.code}`);

  const linked = data
    ? {
        username: data.telegram_username as string | null,
        since: new Intl.DateTimeFormat(
          locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB",
          {
            dateStyle: "medium",
            // The shop's day, not the server's (Vercel runs in UTC).
            timeZone: await shopTimezone(supabase, membership.shop.id),
          },
        ).format(new Date(data.linked_at as string)),
      }
    : null;

  return (
    <Page size="form">
      <PageHeader title={t("title")} />
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <Card>
        <TelegramLink
          shopId={membership.shop.id}
          linked={linked}
          // "@shop_os_bot" or "shop_os_bot": the name without the @.
          botUsername={
            process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, "") || null
          }
        />
      </Card>
    </Page>
  );
}
