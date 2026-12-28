import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { can, type Action, type Role } from "@/lib/permissions";
import { ACTIVE_SHOP_COOKIE, pickMembership } from "@/lib/shop/active-shop";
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

export type Membership = {
  role: Role;
  shop: {
    id: string;
    name: string;
    currency: string;
    language: string;
    logo_url: string | null;
    // T-REP-2: report days are days here (IANA name, e.g. Africa/Cairo).
    timezone: string;
  };
};

/**
 * Every shop the user belongs to, oldest first, with their role in each,
 * read through RLS with their own session. The shop switcher (T-ACC-15)
 * lists these. Throws when the database can't answer: "I couldn't read
 * your shops" must never look like "you have no shop". Pages then show
 * src/app/error.tsx; a form action catches it and answers "generic" (try
 * again), so what was typed stays.
 */
export const getMyMemberships = cache(async (): Promise<Membership[]> => {
  const user = await getUser();
  // No shop until the email is confirmed (T-ACC-12): every Server Action
  // starts here, so they all refuse an unconfirmed account.
  if (!user || !isVerified(user)) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shop_members")
    .select(
      "role, shop:shops!inner(id, name, currency, language, logo_url, timezone)",
    )
    .eq("user_id", user.id)
    .order("created_at");
  if (error) {
    // A network failure has no code, only a message.
    console.error("getMyMemberships failed", error.code || error.message);
    throw new Error("Could not read shop_members");
  }
  return data as unknown as Membership[];
});

/**
 * The OPEN shop and the user's role in it: the one chosen in the switcher
 * (the active_shop cookie) if they belong to it, else their only shop.
 * Null with no shop, or with 2+ shops and no valid choice yet (the /app
 * layout then asks them to choose). Every page and Server Action uses this,
 * and must filter its queries by this shop's id: with two shops, RLS lets
 * the user read both.
 */
export const getMyMembership = cache(async (): Promise<Membership | null> => {
  const memberships = await getMyMemberships();
  if (memberships.length === 0) return null;
  const chosen = (await cookies()).get(ACTIVE_SHOP_COOKIE)?.value;
  return pickMembership(memberships, chosen);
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
