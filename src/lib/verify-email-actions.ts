"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/lib/validation/auth";
import {
  clearPendingEmail,
  getPendingEmail,
  setPendingEmail,
} from "@/lib/verify-email/pending-cookie";
import {
  CHOOSE_PASSWORD_PATH,
  codeSchema,
  resendErrorKey,
  secondsUntilResend,
  verifyErrorKey,
} from "@/lib/verify-email/verify-email";

// T-ACC-12: the two buttons on /verify-email. Which email we're verifying
// comes from the http-only cookie set at sign-up or log-in, never from the
// form, so this page can only ever check a code for that email.

export type VerifyFormState = {
  errors?: Record<string, string>; // field -> key under Auth.errors
  formError?: string; // key under Auth.errors
  values?: { code: string };
  resent?: boolean; // a new code was just sent
  sentAt?: number; // when the last code was sent (ms), for the countdown
};

export async function verifyEmailAction(
  _prev: VerifyFormState,
  formData: FormData,
): Promise<VerifyFormState> {
  const pending = await getPendingEmail();
  if (!pending) redirect("/login");

  const input = { code: String(formData.get("code") ?? "") };
  const parsed = codeSchema.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed), values: input };

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    email: pending.email,
    token: parsed.data.code,
    type: "signup",
  });
  if (error) return { formError: verifyErrorKey(error.code), values: input };

  // Confirmed and logged in (verifyOtp set the session cookies).
  await clearPendingEmail();
  // T-ACC-13: someone else started this account: choose a password first.
  redirect(pending.choosePassword ? CHOOSE_PASSWORD_PATH : "/app");
}

export async function resendCodeAction(): Promise<VerifyFormState> {
  const pending = await getPendingEmail();
  if (!pending) redirect("/login");

  // The button is disabled during the countdown, but a form can be sent
  // without the page: check again here.
  if (secondsUntilResend(pending.sentAt, Date.now()) > 0) {
    return { formError: "tooManyCodes", sentAt: pending.sentAt };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: pending.email,
  });
  // Either way, wait another 60 seconds before the next try.
  const sentAt = Date.now();
  await setPendingEmail({ ...pending, sentAt });
  if (error) return { formError: resendErrorKey(error.code), sentAt };
  return { resent: true, sentAt };
}
