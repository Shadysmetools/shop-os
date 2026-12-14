// T-ACC-9: the small rules of "Continue with Google" (later Facebook and
// Apple). Plain functions, tested in oauth.test.ts; the Server Action is in
// auth-actions.ts, the return route in src/app/auth/callback/route.ts.

/** Providers with a button. Add "facebook" and "apple" once their apps exist. */
export const OAUTH_PROVIDERS = ["google"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

/**
 * The providers switched on in this environment. A provider that Supabase
 * doesn't have yet answers with a raw error page, so its button stays
 * hidden until GOOGLE_SIGN_IN_ENABLED is exactly "true" (README "Sign in
 * with Google"). Off by default. Read on the server, at each request.
 */
export function enabledProviders(): OAuthProvider[] {
  const on: Record<OAuthProvider, boolean> = {
    google: process.env.GOOGLE_SIGN_IN_ENABLED === "true",
  };
  return OAUTH_PROVIDERS.filter((provider) => on[provider]);
}

/** Which page the button was on: only these two, anything else = log in. */
export function oauthFrom(value: unknown): "login" | "signup" {
  return value === "signup" ? "signup" : "login";
}

/**
 * The provider sends `error=access_denied` when I press Cancel on its
 * screen. Anything else went wrong on the way. Keys under Auth.errors.
 */
export function callbackErrorKey(
  error: string | null,
): "oauthCancelled" | "oauthFailed" {
  return error === "access_denied" ? "oauthCancelled" : "oauthFailed";
}

type Identity = { provider: string; created_at?: string };
type UserForCheck = {
  email_confirmed_at?: string | null;
  identities?: Identity[] | null;
};

// "Just linked": the provider's identity was created in the last 10 minutes.
const JUST_LINKED_MS = 10 * 60 * 1000;

/**
 * Pre-account takeover (like T-ACC-13): someone signs up with MY email and
 * a password of theirs, and never confirms. When I later continue with
 * Google, Supabase links Google to that account (same email) and marks the
 * email confirmed. Supabase (GoTrue) already removes the unconfirmed
 * password and email identity when it links, so normally this finds no
 * "email" identity and returns false. It is a BACKSTOP in case that
 * behaviour changes: if a password whose email was never confirmed
 * survives a link, the callback replaces it.
 *
 * true = right after the FIRST link of a provider, the account has a
 * password (an "email" identity) whose email was not confirmed before that
 * link. The callback then replaces the password with a random one: I log
 * in with Google, or set a password with "Forgot password".
 *
 * Only right after the first link: later logins never touch a password
 * the owner has chosen since.
 */
export function passwordUnproven(
  user: UserForCheck,
  now: number = Date.now(),
): boolean {
  const identities = user.identities ?? [];
  if (!identities.some((i) => i.provider === "email")) return false;

  const linkedAt = Math.max(
    ...identities
      .filter((i) => i.provider !== "email" && i.created_at)
      .map((i) => Date.parse(i.created_at!)),
  );
  if (!Number.isFinite(linkedAt) || now - linkedAt > JUST_LINKED_MS)
    return false;

  if (!user.email_confirmed_at) return true;
  // Confirmed by the link itself (same moment, give or take a second),
  // not by the 6-digit code before it.
  return Date.parse(user.email_confirmed_at) >= linkedAt - 1000;
}
