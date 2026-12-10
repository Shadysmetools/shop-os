import { createClient } from "@supabase/supabase-js";

import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import { supabaseEnv } from "@/lib/supabase/server";

// T-ACC-16: send (or send again) the email for an invite. The database says
// what it should say (invite_email: only for a pending, unexpired invite),
// then Supabase sends its magic-link email: it logs the invitee in and opens
// /invite/<token>. A separate client with no cookies, so nothing of the
// owner's own login is involved.
//
// The email template reads the details from the invitee's account: a
// brand-new invitee gets them here (`data`, used when the account is made),
// an existing one got them from invite_email.

type Details = {
  email: string;
  shop_name: string;
  role: "manager" | "cashier";
  invited_by: string;
};

export async function sendInviteEmail(
  token: string,
  origin: string,
): Promise<"sent" | "notFound" | "emailFailed" | "tooSoon" | "tooMany"> {
  const { url, key } = supabaseEnv();
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error: dbError } = await client.rpc("invite_email", {
    p_token: token,
  });
  // One email a minute per invite, 5 in all (the database decides).
  if (dbError && /too soon/i.test(dbError.message)) return "tooSoon";
  if (dbError && /too many/i.test(dbError.message)) return "tooMany";
  const invite = (data as Details[] | null)?.[0];
  if (!invite) return "notFound";

  const { error } = await client.auth.signInWithOtp({
    email: invite.email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${origin}/invite/${token}`,
      data: {
        invite_shop: invite.shop_name,
        invite_by: invite.invited_by,
        invite_role_en: en.Staff.roles[invite.role],
        invite_role_ar: ar.Staff.roles[invite.role],
      },
    },
  });
  return error ? "emailFailed" : "sent";
}
