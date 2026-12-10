import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/auth/auth-shell";
import { WelcomeForm } from "@/components/auth/welcome-form";
import { getMyMemberships, requireUser } from "@/lib/auth";

// T-ACC-9: a first Google sign-in has no shop (Google sends no shop name).
// /auth/callback sends them here once, to name it. Anyone who already
// belongs to a shop goes straight to /app.
export default async function WelcomePage() {
  await requireUser();
  if ((await getMyMemberships()).length > 0) redirect("/app");
  const t = await getTranslations("Welcome");

  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")}>
      <WelcomeForm />
    </AuthShell>
  );
}
