import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/auth/auth-shell";
import { VerifyEmailForm } from "@/components/auth/verify-email-form";
import { getUser, isVerified } from "@/lib/auth";
import {
  getPendingEmail,
  resendWaitNow,
} from "@/lib/verify-email/pending-cookie";

// T-ACC-12: after sign-up (or logging in before confirming), type the
// 6-digit code from the email here. Which email: the http-only cookie set by
// the sign-up / log-in action, never the URL.
export default async function VerifyEmailPage() {
  const user = await getUser();
  if (user && isVerified(user)) redirect("/app");

  const pending = await getPendingEmail();
  // Nothing waiting for a code: log in (which sends a new code if needed).
  if (!pending) redirect("/login");

  const t = await getTranslations("Auth");

  return (
    <AuthShell
      title={t("verifyTitle")}
      footerText={t("wrongEmail")}
      footerLink={{ href: "/signup", label: t("startAgain") }}
    >
      <p className="text-center text-muted-foreground">
        {t.rich("verifySubtitle", {
          email: () => (
            <bdi dir="ltr" className="font-medium text-foreground">
              {pending.email}
            </bdi>
          ),
        })}
      </p>
      <VerifyEmailForm
        sentAt={pending.sentAt}
        initialSecondsLeft={resendWaitNow(pending)}
      />
    </AuthShell>
  );
}
