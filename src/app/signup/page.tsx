import { getTranslations } from "next-intl/server";

import { AuthShell } from "@/components/auth/auth-shell";
import { SignUpForm } from "@/components/auth/sign-up-form";

// Sign up creates the user, the shop and the owner membership in one go
// (see src/lib/auth-actions.ts and the create_shop_on_signup migration).
export default async function SignUpPage() {
  const t = await getTranslations("Auth");

  return (
    <AuthShell
      title={t("signUpTitle")}
      subtitle={t("signUpSubtitle")}
      footerText={t("haveAccount")}
      footerLink={{ href: "/login", label: t("goToLogIn") }}
    >
      <SignUpForm />
    </AuthShell>
  );
}
