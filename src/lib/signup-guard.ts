import { createClient as createPlainClient } from "@supabase/supabase-js";

import { supabaseEnv } from "@/lib/supabase/server";

// T-ACC-13: stop a "pre-account takeover". Signing up again with an email
// whose account isn't confirmed yet returns the SAME account, with the
// password chosen by whoever signed up first. If that was someone else,
// they would know the password once the real owner types the code.
//
// So after every sign-up we check whether the typed password is the
// account's. If not, the old password is blanked right away (nobody can
// log in with a password then), and the person chooses their own after
// the code.
//
// Uses the SECRET (service_role) key: on the allow list in CLAUDE.md rule 3.
// Server-only; it never touches the browser.

export type GuardResult =
  | "theirs" // the typed password is the account's: nothing to do
  | "wiped" // it wasn't: the old password is gone
  | "notWiped"; // it wasn't, and the wipe failed (logged)

const noSession = { persistSession: false, autoRefreshToken: false };

export async function guardRepeatSignUp(
  email: string,
  password: string,
  userId: string,
): Promise<GuardResult> {
  const { url, key } = supabaseEnv();

  // A separate client with no cookies: this check never logs anyone in.
  // For an unconfirmed account, Supabase answers "email_not_confirmed"
  // only when the password is right.
  const probe = createPlainClient(url, key, { auth: noSession });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (!error || error.code === "email_not_confirmed") return "theirs";

  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    console.error("signup-guard: SUPABASE_SECRET_KEY is not set");
    return "notWiped";
  }
  // Blank the old password (migration wipe_unconfirmed_password). Not the
  // Auth admin API: that would also cancel the code just emailed.
  const admin = createPlainClient(url, secretKey, { auth: noSession });
  const { data, error: wipeError } = await admin.rpc(
    "wipe_unconfirmed_password",
    { p_user_id: userId },
  );
  if (wipeError) {
    // Never log the email or the password.
    console.error("signup-guard: password wipe failed", wipeError.code);
    return "notWiped";
  }
  // false: the account was confirmed in the meantime, nothing was wiped.
  return data === true ? "wiped" : "notWiped";
}
