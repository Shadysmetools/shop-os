import { getTranslations } from "next-intl/server";

import { AuthShell } from "@/components/auth/auth-shell";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { OAuthMessage } from "@/components/auth/oauth-message";
import { SignUpForm } from "@/components/auth/sign-up-form";

// Sign up creates the user, the shop and the owner membership in one go
// (see src/lib/auth-actions.ts and the create_shop_on_signup migration).
export default async function SignUpPage({
  searchParams,
}: PageProps<"/signup">) {
  const t = await getTranslations("Auth");
  const { oauth } = await searchParams;

  return (
    <AuthShell
      title={t("signUpTitle")}
      subtitle={t("signUpSubtitle")}
      footerText={t("haveAccount")}
      footerLink={{ href: "/login", label: t("goToLogIn") }}
    >
      <OAuthMessage oauth={oauth} />
      <OAuthButtons from="signup" />
      <SignUpForm />
    </AuthShell>
  );
}
