import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { getUser } from "@/lib/auth";

// T-ACC-8: the reset email's link (through /auth/confirm) logs the user in
// and lands here. Without that login there is nothing to reset: send them
// back to ask for a link.
// T-ACC-13: also opened right after the sign-up code when someone else had
// started this account (?reason=newAccount): their password was wiped, so
// this person chooses their own here.
export default async function ResetPasswordPage({
  searchParams,
}: PageProps<"/reset-password">) {
  const user = await getUser();
  if (!user) redirect("/forgot-password?error=linkExpired");

  const t = await getTranslations("Auth");
  const { reason } = await searchParams;

  return (
    <AuthShell
      title={t("resetTitle")}
      subtitle={reason === "newAccount" ? t("newAccountPassword") : undefined}
    >
      <ResetPasswordForm />
    </AuthShell>
  );
}
