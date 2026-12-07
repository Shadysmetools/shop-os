import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { getUser } from "@/lib/auth";

// T-ACC-8: the reset email's link (through /auth/confirm) logs the user in
// and lands here. Without that login there is nothing to reset: send them
// back to ask for a link.
export default async function ResetPasswordPage() {
  const user = await getUser();
  if (!user) redirect("/forgot-password?error=linkExpired");

  const t = await getTranslations("Auth");

  return (
    <AuthShell title={t("resetTitle")}>
      <ResetPasswordForm />
    </AuthShell>
  );
}
