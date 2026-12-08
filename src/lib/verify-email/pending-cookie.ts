import { cookies } from "next/headers";

import {
  PENDING_EMAIL_COOKIE,
  readPendingEmail,
  secondsUntilResend,
  writePendingEmail,
  type PendingEmail,
} from "./verify-email";

// T-ACC-12: read and write the "pending email" cookie from Server Actions
// and pages. http-only: page scripts can't read it. One day: plenty for a
// code that expires after 10 minutes and can be sent again.

export async function getPendingEmail(): Promise<PendingEmail | null> {
  return readPendingEmail((await cookies()).get(PENDING_EMAIL_COOKIE)?.value);
}

export async function setPendingEmail(pending: PendingEmail) {
  (await cookies()).set(PENDING_EMAIL_COOKIE, writePendingEmail(pending), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24,
  });
}

export async function clearPendingEmail() {
  (await cookies()).delete(PENDING_EMAIL_COOKIE);
}

/** Seconds before "Resend code" works again, for the page's first paint. */
export function resendWaitNow(pending: PendingEmail): number {
  return secondsUntilResend(pending.sentAt, Date.now());
}
