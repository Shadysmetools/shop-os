import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { userCan } from "@/lib/auth";

// Staff page placeholder: the members list and invites come in T-ACC-6.
// Owner only (PRD 01 Roles: "Invite and remove staff").
export default async function StaffPage() {
  if (!(await userCan("staff.manage"))) return <NotAllowed />;
  const t = await getTranslations("App.staff");

  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("comingSoon")}</p>
    </div>
  );
}
