import { randomBytes } from "node:crypto";

import {
  createClient as createPlainClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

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

/**
 * T-ACC-13: right after a SIGN-UP confirmation (the code, or the link in the
 * "Confirm signup" email), with the person's OWN logged-in client.
 * `vouched` = this browser typed the password at sign-up and the guard
 * above found it was the account's.
 *
 * - a vouched password: "ok", carry on
 * - a password nobody here vouched for (someone clicked the confirmation
 *   email of a sign-up they didn't make, or confirmed on another device):
 *   replaced with a random one, then "choose"
 * - no password: "noPassword" (a later sign-up wiped it -> choose one;
 *   or a staff invitee, who has none by design)
 *
 * Their own session, not the admin API: changing a password through the
 * admin API would log them out right here.
 */
export async function afterSignUpConfirmed(
  supabase: SupabaseClient,
  vouched: boolean,
): Promise<"ok" | "choose" | "noPassword"> {
  const { data: has, error } = await supabase.rpc("my_password_is_set");
  if (error) console.error("signup-guard: password check failed", error.code);
  if (!error && has === false) return "noPassword";
  if (!error && has === true && vouched) return "ok";

  // Someone else may know this password: nobody will after this.
  const { error: replaceError } = await supabase.auth.updateUser({
    // 48 random bytes -> 64 characters; nobody ever sees it.
    password: randomBytes(48).toString("base64url"),
  });
  if (replaceError) {
    console.error("signup-guard: password replace failed", replaceError.code);
  }
  return "choose";
}
