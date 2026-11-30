import { redirect } from "next/navigation";
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

// Data Access Layer: the real login check, as close to the data as possible.
// The proxy only redirects early; Next.js 16's docs say it must not be the
// only line of defence. RLS in the database is the last one.

/** The logged-in user, checked with Supabase Auth (not just read from the cookie). */
export const getUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

/** Use at the top of every page under /app. */
export async function requireUser() {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * The user's shop, read through RLS with their own session. Today a user has
 * one shop; the shop switcher (ACC-7) and current_shop_id() come later.
 */
export const getMyShop = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("shops")
    .select("id, name")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return data;
});
