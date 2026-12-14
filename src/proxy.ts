import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { proxyRedirect } from "@/lib/proxy-route";
import { supabaseEnv } from "@/lib/supabase/server";
import {
  isVerified,
  PENDING_EMAIL_COOKIE,
} from "@/lib/verify-email/verify-email";

// Next.js 16 "proxy" (formerly middleware). It runs before the pages below:
//   1. refreshes the Supabase login cookie when it is about to expire, and
//   2. sends logged-out visitors on /app to /login straight away.
// This is the fast, early check only. Each /app page and Server Action checks
// again with requireUser() (src/lib/auth.ts), and RLS checks in the database.
// Server Actions are not redirected here: only their own check counts.

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { url, key } = supabaseEnv();

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Asks Supabase Auth, which also refreshes an expiring session.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Where to send them (src/lib/proxy-route.ts, T-ACC-12): logged out ->
  // /login, waiting for the email code -> /verify-email, already in -> /app.
  const to = proxyRedirect(request.nextUrl.pathname, {
    user: user && { verified: isVerified(user) },
    hasPendingEmail: request.cookies.has(PENDING_EMAIL_COOKIE),
    // Next marks a Server Action request with this header.
    isAction: request.method === "POST" && request.headers.has("next-action"),
  });
  if (to) return redirectKeepingCookies(to, request, response);

  return response;
}

// getUser() may have just refreshed the login, and Supabase replaces the old
// refresh token when it does. A redirect is a new response, so copy the fresh
// cookies onto it, or the browser keeps a used-up token and gets logged out.
function redirectKeepingCookies(
  to: string,
  request: NextRequest,
  response: NextResponse,
) {
  // 303 = open it as a normal visit. The default (307) would send a form
  // posted before the page was ready on to the log-in page.
  const redirect = NextResponse.redirect(
    new URL(to, request.url),
    request.method === "POST" ? 303 : 307,
  );
  for (const cookie of response.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  return redirect;
}

// Only the pages that need the login. The home page and /api/health skip it.
// /reset-password needs the login too (T-ACC-8): it is listed so its cookie
// gets refreshed here, where it can be saved. /verify-email (T-ACC-12):
// a confirmed user there goes to /app.
export const config = {
  matcher: [
    "/app",
    "/app/:path*",
    "/login",
    "/signup",
    "/reset-password",
    "/verify-email",
  ],
};
