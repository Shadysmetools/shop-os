import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/auth/auth-shell";
import { WelcomeForm } from "@/components/auth/welcome-form";
import { Button } from "@/components/ui/button";
import { getMyMemberships, requireUser } from "@/lib/auth";
import { logOutAction } from "@/lib/auth-actions";

// T-ACC-9: a first Google sign-in has no shop (Google sends no shop name).
// /auth/callback sends them here once, to name it. Anyone who already
// belongs to a shop goes straight to /app.
export default async function WelcomePage() {
  await requireUser();
  if ((await getMyMemberships()).length > 0) redirect("/app");
  const t = await getTranslations("Welcome");
  const tApp = await getTranslations("App");

  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")}>
      <WelcomeForm />
      {/* Invited staff have no shop until they accept: this page must not
          turn them into owners of an empty shop by mistake. */}
      <div className="flex flex-col gap-2 border-t pt-4">
        <p className="text-sm text-muted-foreground">{t("invited")}</p>
        <form action={logOutAction}>
          <Button type="submit" variant="ghost" size="sm">
            {tApp("logOut")}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}
