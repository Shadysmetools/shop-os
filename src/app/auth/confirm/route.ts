import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { safeNext } from "@/lib/safe-next";
import { afterSignUpConfirmed } from "@/lib/signup-guard";
import { createClient } from "@/lib/supabase/server";
import {
  clearPendingEmail,
  getPendingEmail,
} from "@/lib/verify-email/pending-cookie";
import { CHOOSE_PASSWORD_PATH } from "@/lib/verify-email/verify-email";

// The link in Supabase Auth emails (supabase/templates/magic_link.html) lands
// here with a one-time token_hash. verifyOtp turns it into a login on THIS
// device (the session cookies are set on this response), then we go on to
// `next`, for example /invite/<token>.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = safeNext(searchParams.get("next"), request.nextUrl.origin);

  if (tokenHash && type) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    if (!error) {
      // Confirmed: the "waiting for a code" cookie has nothing left to do
      // (T-ACC-12).
      const pending = await getPendingEmail();
      await clearPendingEmail();
      let to = next;
      // T-ACC-13: a sign-up confirmation link (confirmation.html). Keep a
      // password only if THIS browser typed it at sign-up and the guard
      // approved it; otherwise it's replaced, so nobody knows it, and the
      // person chooses one. A staff invite (Supabase sends this email to a
      // new address) goes on to the invite page: the check has already
      // made the account safe, and invitees log in by email link.
      if (type === "signup" && data.user) {
        const vouched =
          pending !== null &&
          pending.email === data.user.email &&
          !pending.choosePassword;
        const result = await afterSignUpConfirmed(supabase, vouched);
        if (result !== "ok" && !next.startsWith("/invite/")) {
          to = CHOOSE_PASSWORD_PATH;
        }
      }
      return NextResponse.redirect(new URL(to, request.url));
    }
  }
  // Expired or already used link. A reset link goes back to "Forgot
  // password" with a message, so the user can ask for a new one (T-ACC-8).
  // An invite email's link goes to the invite page, which offers a fresh
  // email while the invite is still valid (T-ACC-16). Any other link: log
  // in normally instead.
  const fallback =
    type === "recovery"
      ? "/forgot-password?error=linkExpired"
      : /^\/invite\/[\w-]+$/.test(next)
        ? `${next}?link=expired`
        : "/login";
  return NextResponse.redirect(new URL(fallback, request.url));
}
