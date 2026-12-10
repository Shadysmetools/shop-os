// T-ACC-15: the shop switcher. Someone in more than one shop picks which
// one is open; the choice is kept in the http-only cookie below.
//
// The cookie is never trusted alone: it only CHOOSES among the shops you
// belong to right now (read through RLS), and RLS still checks every row.

export const ACTIVE_SHOP_COOKIE = "active_shop";

/**
 * The open shop: the cookie's one if I'm in it, else my only shop. With two
 * or more and no valid choice, nothing: the app asks me to choose, and every
 * Server Action refuses meanwhile, so nothing acts on a guessed shop.
 */
export function pickMembership<M extends { shop: { id: string } }>(
  memberships: M[],
  cookieShopId: string | undefined,
): M | null {
  const chosen = memberships.find((m) => m.shop.id === cookieShopId);
  if (chosen) return chosen;
  return memberships.length === 1 ? memberships[0] : null;
}

/**
 * A form carries the shop its page was opened for (a hidden "shopId").
 * True when that isn't the open shop any more: the owner switched shop in
 * another tab. Saving then must not land in the newly opened shop, so the
 * action refuses ("shopChanged": reload the page). A form without the field
 * just uses the open shop. This catches stale tabs; it isn't a security
 * check (you can only ever reach shops you belong to, and RLS still applies).
 */
export function formIsForAnotherShop(
  formData: FormData,
  openShopId: string,
): boolean {
  const pageShopId = formData.get("shopId");
  return typeof pageShopId === "string" && pageShopId !== openShopId;
}

/** Remember the open shop (http-only cookie, a year: a preference). */
export async function setActiveShop(shopId: string) {
  const { cookies } = await import("next/headers");
  (await cookies()).set(ACTIVE_SHOP_COOKIE, shopId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}
