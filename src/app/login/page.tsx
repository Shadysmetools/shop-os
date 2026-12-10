import { getTranslations } from "next-intl/server";

import { AuthShell } from "@/components/auth/auth-shell";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { OAuthMessage } from "@/components/auth/oauth-message";
import { LogInForm } from "@/components/auth/log-in-form";

export default async function LogInPage({ searchParams }: PageProps<"/login">) {
  const t = await getTranslations("Auth");
  const { oauth } = await searchParams;

  return (
    <AuthShell
      title={t("logInTitle")}
      footerText={t("noAccount")}
      footerLink={{ href: "/signup", label: t("goToSignUp") }}
    >
      <OAuthMessage oauth={oauth} />
      <OAuthButtons from="login" />
      <LogInForm />
    </AuthShell>
  );
}
