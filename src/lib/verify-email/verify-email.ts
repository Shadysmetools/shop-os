import { z } from "zod";

// T-ACC-12: plain logic for the 6-digit code screen (/verify-email). No
// Next.js or Supabase here, so it is easy to test. The Server Actions are in
// src/lib/verify-email-actions.ts.

/** Seconds before "Resend code" can be pressed again. */
export const RESEND_WAIT_SECONDS = 60;

// People type the code on Arabic keyboards too: ٠-٩ (Arabic-Indic) and ۰-۹
// (Persian) become 0-9. Spaces and dashes from copy-paste are dropped.
function normalizeCode(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s-]/g, "");
}

export const codeSchema = z.object({
  code: z
    .string()
    .transform(normalizeCode)
    .pipe(z.string().regex(/^\d{6}$/, { error: "codeInvalid" })),
});

// Supabase Auth error codes -> our keys under Auth.errors. Supabase's own
// text is never shown.
const verifyKeys: Record<string, string> = {
  // Supabase says "expired" for a wrong code too: one message for both.
  otp_expired: "codeWrong",
  invalid_credentials: "codeWrong",
  over_request_rate_limit: "tooManyTries",
};

export function verifyErrorKey(code: string | undefined): string {
  return (code && verifyKeys[code]) || "generic";
}

const resendKeys: Record<string, string> = {
  over_email_send_rate_limit: "tooManyCodes",
  over_request_rate_limit: "tooManyCodes",
};

export function resendErrorKey(code: string | undefined): string {
  return (code && resendKeys[code]) || "generic";
}

// The "pending email" cookie: which email is waiting for its code, and when
// the last code was sent (so the countdown survives a reload). Kept in an
// http-only cookie, never in the URL (URLs end up in logs and history).
export type PendingEmail = {
  email: string;
  sentAt: number;
  // T-ACC-13: the account was started by someone with another password,
  // so after the code this person must choose their own.
  choosePassword?: boolean;
};

/** Where to go after confirming, for an account that must choose a password. */
export const CHOOSE_PASSWORD_PATH = "/reset-password?reason=newAccount";

const pendingSchema = z.object({
  email: z.email(),
  sentAt: z.number().int().nonnegative(),
  choosePassword: z.boolean().optional(),
});

export function writePendingEmail(pending: PendingEmail): string {
  return JSON.stringify(pending);
}

/** null for a missing, broken or edited cookie. */
export function readPendingEmail(
  value: string | undefined,
): PendingEmail | null {
  if (!value) return null;
  try {
    const parsed = pendingSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Whole seconds left before a new code may be asked for (0 = now). */
export function secondsUntilResend(sentAt: number, now: number): number {
  const left = Math.ceil((sentAt + RESEND_WAIT_SECONDS * 1000 - now) / 1000);
  return Math.min(RESEND_WAIT_SECONDS, Math.max(0, left));
}

/** Name of the http-only cookie. The proxy reads it too (src/proxy.ts). */
export const PENDING_EMAIL_COOKIE = "pending_email";

/**
 * Has this account typed the code from its sign-up email? Invited staff are
 * confirmed by the link in their invite email. Used by requireUser(),
 * getMyMembership() and the proxy.
 */
export function isVerified(user: { email_confirmed_at?: string | null }) {
  return Boolean(user.email_confirmed_at);
}
