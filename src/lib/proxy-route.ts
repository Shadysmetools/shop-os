// T-ACC-12: the proxy's early redirects as a plain function, so they can be
// tested without Next. src/proxy.ts asks Supabase who is logged in, then
// asks this where to send them. null = let the page load.

type Who = {
  user: { verified: boolean } | null;
  hasPendingEmail: boolean; // the "pending email" cookie from sign-up/log-in
  isAction?: boolean; // a form's Save (Server Action), not a page visit
};

function isApp(path: string) {
  return path === "/app" || path.startsWith("/app/");
}

export function proxyRedirect(path: string, who: Who): string | null {
  // An action checks the login itself (requireUser), and can send the person
  // to log in. Next can't follow a redirect from here: they'd get "The page
  // didn't load".
  if (who.isAction) return null;
  const verified = who.user?.verified === true;

  if (isApp(path) && !verified) {
    // Waiting for the code (or a session without a confirmed email): the
    // code screen. Otherwise: log in.
    return who.hasPendingEmail || who.user ? "/verify-email" : "/login";
  }
  // Already in? Skip the forms. Only for a confirmed account: an unconfirmed
  // one must be able to log in again, which sends a fresh code.
  if (
    verified &&
    (path === "/login" || path === "/signup" || path === "/verify-email")
  ) {
    return "/app";
  }
  return null;
}
