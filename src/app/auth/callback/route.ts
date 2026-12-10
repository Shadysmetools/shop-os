import { NextResponse, type NextRequest } from "next/server";

import { callbackErrorKey, oauthFrom, passwordUnproven } from "@/lib/oauth";
import { afterSignUpConfirmed } from "@/lib/signup-guard";
import { createClient } from "@/lib/supabase/server";

// T-ACC-9 (#76): Google (via Supabase) sends the browser back here.
// - ?error=...: cancelled on Google's screen, or something failed there.
// - ?code=...: a one-time code. exchangeCodeForSession turns it into a
//   login on THIS browser (PKCE: it only works where the button was
//   pressed). The session cookies are set on this response.
// Then: no shop yet (a first Google sign-in) -> /welcome to name it;
// otherwise /app. `from` (login | signup) is where a problem goes back to.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const from = oauthFrom(searchParams.get("from"));
  const go = (path: string) =>
    NextResponse.redirect(new URL(path, request.url));
  const back = (key: string) => go(`/${from}?oauth=${key}`);

  const code = searchParams.get("code");
  if (!code) return back(callbackErrorKey(searchParams.get("error")));

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    if (error) console.error("exchangeCodeForSession failed", error.code);
    return back("oauthFailed");
  }

  // Pre-account takeover (oauth.ts): an account whose email was never
  // confirmed before this Google link may have someone else's password.
  // Replace it with a random one (T-ACC-13's guard, with my own session).
  if (passwordUnproven(data.user)) await afterSignUpConfirmed(supabase, false);

  // Any shop? RLS: I only see my own memberships.
  const { count, error: countError } = await supabase
    .from("shop_members")
    .select("shop_id", { count: "exact", head: true })
    .eq("user_id", data.user.id);
  return go(!countError && count === 0 ? "/welcome" : "/app");
}
