import { getTranslations } from "next-intl/server";

import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";

// T-ACC-8: "Forgot password?" on the login page opens this.
// ?error=linkExpired comes from an old or used reset link.
export default async function ForgotPasswordPage({
  searchParams,
}: PageProps<"/forgot-password">) {
  const t = await getTranslations("Auth");
  const { error } = await searchParams;

  return (
    <AuthShell
      title={t("forgotTitle")}
      subtitle={t("forgotSubtitle")}
      footerText={t("rememberedPassword")}
      footerLink={{ href: "/login", label: t("goToLogIn") }}
    >
      <ForgotPasswordForm linkExpired={error === "linkExpired"} />
    </AuthShell>
  );
}
