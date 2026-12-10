import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-15: cancelling an invite acts on the OPEN shop only. Someone who
// owns two shops may delete invites of both through RLS, so the action adds
// the open shop to the query. Supabase and Next are replaced.
const membership = vi.hoisted(() => ({
  current: null as null | { role: string; shop: { id: string } },
}));
const calls = vi.hoisted(() => ({ eq: [] as [string, string][] }));
const from = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  getMyMembership: async () => membership.current,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from, rpc }),
  supabaseEnv: () => ({}),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const cookieSet = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: cookieSet }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));

const { acceptInviteAction, cancelInviteAction, createInviteAction } =
  await import("./invite-actions");

const inviteId = "5a000000-0000-4000-8000-0000000000c1";
const form = () => {
  const data = new FormData();
  data.set("id", inviteId);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.eq = [];
  membership.current = { role: "owner", shop: { id: "shop-a" } };
  const query = {
    delete: () => query,
    eq: (column: string, value: string) => {
      calls.eq.push([column, value]);
      return query;
    },
    then: (resolve: (v: unknown) => void) => resolve({ error: null }),
  };
  from.mockReturnValue(query);
});

describe("cancelInviteAction", () => {
  it("deletes the invite in the open shop only", async () => {
    await cancelInviteAction(form());
    expect(from).toHaveBeenCalledWith("invites");
    expect(calls.eq).toEqual(
      expect.arrayContaining([
        ["id", inviteId],
        ["shop_id", "shop-a"],
      ]),
    );
  });

  it.each([
    ["a manager", { role: "manager", shop: { id: "shop-a" } }],
    ["no open shop", null],
  ])("%s: nothing deleted", async (_, who) => {
    membership.current = who;
    await cancelInviteAction(form());
    expect(from).not.toHaveBeenCalled();
  });
});

describe("createInviteAction", () => {
  it("a page opened for another shop: refused, nothing sent", async () => {
    const data = new FormData();
    data.set("shopId", "shop-b");
    data.set("email", "sara@example.com");
    data.set("role", "cashier");
    expect(await createInviteAction({}, data)).toEqual({
      formError: "shopChanged",
    });
    expect(from).not.toHaveBeenCalled();
  });
});

describe("acceptInviteAction", () => {
  it("opens the shop just joined (someone may already have a shop)", async () => {
    const joined = "5a000000-0000-4000-8000-0000000000d1";
    rpc.mockResolvedValue({ data: joined, error: null });
    const data = new FormData();
    data.set("token", "a".repeat(43));
    await expect(acceptInviteAction({}, data)).rejects.toThrow("REDIRECT /app");
    expect(cookieSet).toHaveBeenCalledWith(
      "active_shop",
      joined,
      expect.objectContaining({ httpOnly: true }),
    );
  });
});
