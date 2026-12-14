import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-15: choosing a shop in the switcher. Only a shop I belong to can be
// chosen; the choice goes in an http-only cookie, then home. Next and the
// memberships are replaced.
const memberships = vi.hoisted(() => ({ current: [] as unknown[] }));
const set = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
);
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
  getMyMemberships: async () => memberships.current,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/cache", () => ({ revalidatePath }));

const { chooseShopAction } = await import("./shop-actions");

const shopA = "5a000000-0000-4000-8000-00000000000a";
const shopB = "5a000000-0000-4000-8000-00000000000b";
const form = (shopId: string) => {
  const data = new FormData();
  data.set("shopId", shopId);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  memberships.current = [{ shop: { id: shopA } }, { shop: { id: shopB } }];
});

describe("chooseShopAction", () => {
  it("one of my shops: remembered (http-only), then home", async () => {
    await expect(chooseShopAction(form(shopB))).rejects.toThrow(
      "REDIRECT /app",
    );
    expect(set).toHaveBeenCalledWith(
      "active_shop",
      shopB,
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/app", "layout");
  });

  it.each([
    ["a shop I'm not in", "5a000000-0000-4000-8000-0000000000ff"],
    ["not an id", "../etc"],
  ])("%s: nothing remembered", async (_, shopId) => {
    await expect(chooseShopAction(form(shopId))).rejects.toThrow(
      "REDIRECT /app",
    );
    expect(set).not.toHaveBeenCalled();
  });
});
