import { getTranslations } from "next-intl/server";

import { AuthShell } from "@/components/auth/auth-shell";
import { LogInForm } from "@/components/auth/log-in-form";

export default async function LogInPage() {
  const t = await getTranslations("Auth");

  return (
    <AuthShell
      title={t("logInTitle")}
      footerText={t("noAccount")}
      footerLink={{ href: "/signup", label: t("goToSignUp") }}
    >
      <LogInForm />
    </AuthShell>
  );
}
