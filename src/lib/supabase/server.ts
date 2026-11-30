import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

// The Supabase client for server code (pages, layouts, Server Actions).
// It uses the PUBLISHABLE key plus the user's login cookie, so every query
// runs as that user and RLS decides what they see. Never the secret key here
// (CLAUDE.md rule 3).

export function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see .env.example)",
    );
  }
  return { url, key };
}

export async function createClient() {
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Pages can't set cookies, only Server Actions and the proxy can.
          // The proxy (src/proxy.ts) refreshes the login cookie, so this is safe.
        }
      },
    },
  });
}
