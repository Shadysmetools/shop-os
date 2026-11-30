import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { userCan } from "@/lib/auth";

// Shop settings placeholder: the form (name, logo, currency, language) comes
// in T-ACC-7. Owner only (PRD 01 Roles: "Shop settings, billing").
export default async function SettingsPage() {
  if (!(await userCan("settings.manage"))) return <NotAllowed />;
  const t = await getTranslations("App.settings");

  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("comingSoon")}</p>
    </div>
  );
}
