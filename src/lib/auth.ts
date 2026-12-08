import { redirect } from "next/navigation";
import { cache } from "react";

import { can, type Action, type Role } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { isVerified } from "@/lib/verify-email/verify-email";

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

export { isVerified };

/** Use at the top of every page under /app. */
export async function requireUser() {
  const user = await getUser();
  if (!user) redirect("/login");
  if (!isVerified(user)) redirect("/verify-email");
  return user;
}

type Membership = {
  role: Role;
  shop: {
    id: string;
    name: string;
    currency: string;
    language: string;
    logo_url: string | null;
  };
};

/**
 * The user's shop and their role in it, read through RLS with their own
 * session. Today a user has one shop; the shop switcher (ACC-7) and
 * current_shop_id() come later.
 */
export const getMyMembership = cache(async (): Promise<Membership | null> => {
  const user = await getUser();
  // No shop until the email is confirmed (T-ACC-12): every Server Action
  // starts here, so they all refuse an unconfirmed account.
  if (!user || !isVerified(user)) return null;

  const supabase = await createClient();
  const { data } = await supabase
    .from("shop_members")
    .select("role, shop:shops!inner(id, name, currency, language, logo_url)")
    .eq("user_id", user.id)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return (data as Membership | null) ?? null;
});

export async function getMyShop() {
  return (await getMyMembership())?.shop ?? null;
}

/**
 * Server-side role check for a page or Server Action. The menu hides links
 * with can() too, but this is the check that counts after the database.
 */
export async function userCan(action: Action) {
  return can((await getMyMembership())?.role, action);
}
