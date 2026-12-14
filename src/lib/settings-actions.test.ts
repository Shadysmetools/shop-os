import { describe, expect, it, vi } from "vitest";

// T-ACC-15: the settings form of shop A, still open in a tab after
// switching to shop B in another tab, must not overwrite shop B.
const from = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
  getMyMembership: async () => ({ role: "owner", shop: { id: "shop-b" } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from, storage: { from } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { saveSettingsAction } = await import("./settings-actions");

describe("saveSettingsAction", () => {
  it("a page opened for another shop: refused, nothing saved", async () => {
    const data = new FormData();
    data.set("shopId", "shop-a");
    data.set("name", "Shop A renamed");
    expect(await saveSettingsAction({}, data)).toEqual({
      formError: "shopChanged",
    });
    expect(from).not.toHaveBeenCalled();
  });
});
