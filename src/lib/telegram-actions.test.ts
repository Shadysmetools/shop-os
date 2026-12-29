import { beforeEach, describe, expect, it, vi } from "vitest";

// T-AI-2: Settings → Telegram's Server Actions, without a database or Next.
const membership = vi.hoisted(() => ({ current: vi.fn() }));
const rpc = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  getMyMembership: membership.current,
  requireUser: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));

const { linkTelegramAction, unlinkTelegramAction } =
  await import("./telegram-actions");

const form = (shopId: string) => {
  const data = new FormData();
  data.set("shopId", shopId);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  membership.current.mockResolvedValue({
    role: "owner",
    shop: { id: "shop-a" },
  });
});

describe("a page left open for another shop (switched in another tab)", () => {
  it("gets no code and unlinks nothing", async () => {
    expect(await linkTelegramAction({}, form("shop-b"))).toEqual({
      formError: "shopChanged",
    });
    expect(await unlinkTelegramAction({}, form("shop-b"))).toEqual({
      formError: "shopChanged",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("linkTelegramAction", () => {
  it("a code for the open shop, and the page is read again (the bot may have linked it)", async () => {
    rpc.mockResolvedValue({ data: [{ code: "482913" }], error: null });
    expect(await linkTelegramAction({}, form("shop-a"))).toEqual({
      code: "482913",
    });
    expect(rpc).toHaveBeenCalledWith("create_telegram_link_code", {
      p_shop_id: "shop-a",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/app/settings/telegram");
  });

  it("a manager is told no before anything is asked", async () => {
    membership.current.mockResolvedValue({
      role: "manager",
      shop: { id: "shop-a" },
    });
    expect(await linkTelegramAction({}, form("shop-a"))).toEqual({
      formError: "notAllowed",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("unlinkTelegramAction", () => {
  it("unlinks the open shop", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await unlinkTelegramAction({}, form("shop-a"))).toEqual({
      unlinked: true,
    });
    expect(rpc).toHaveBeenCalledWith("unlink_telegram", {
      p_shop_id: "shop-a",
    });
  });
});
