import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { supabaseEnv } from "@/lib/supabase/server";

// Next.js 16 "proxy" (formerly middleware). It runs before the pages below:
//   1. refreshes the Supabase login cookie when it is about to expire, and
//   2. sends logged-out visitors on /app to /login straight away.
// This is the fast, early check only. Each /app page checks again with
// requireUser() (src/lib/auth.ts), and RLS checks in the database.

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

  const path = request.nextUrl.pathname;
  if (!user && (path === "/app" || path.startsWith("/app/"))) {
    return redirectKeepingCookies("/login", request, response);
  }
  // Logged in already? Skip the forms.
  if (user && (path === "/login" || path === "/signup")) {
    return redirectKeepingCookies("/app", request, response);
  }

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
  const redirect = NextResponse.redirect(new URL(to, request.url));
  for (const cookie of response.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  return redirect;
}

// Only the pages that need the login. The home page and /api/health skip it.
// /reset-password needs the login too (T-ACC-8): it is listed so its cookie
// gets refreshed here, where it can be saved.
export const config = {
  matcher: ["/app", "/app/:path*", "/login", "/signup", "/reset-password"],
};
