import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-15: cancelling an invite acts on the OPEN shop only. Someone who
// owns two shops may delete invites of both through RLS, so the action adds
// the open shop to the query. Supabase and Next are replaced.
const membership = vi.hoisted(() => ({
  current: null as null | { role: string; shop: { id: string } },
}));
const calls = vi.hoisted(() => ({
  eq: [] as [string, string][],
  inserted: [] as unknown[],
  deleted: 0,
  // What each query answers, in order (default: fine, nothing).
  results: [] as { data?: unknown; error?: { message: string } | null }[],
}));
const sendInviteEmail = vi.hoisted(() => vi.fn());
vi.mock("./invite-email", () => ({ sendInviteEmail }));
const from = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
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
  headers: async () => new Headers({ origin: "https://shop.test" }),
  cookies: async () => ({ set: cookieSet }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));

const {
  acceptInviteAction,
  cancelInviteAction,
  createInviteAction,
  resendInviteAction,
  sendFreshLinkAction,
} = await import("./invite-actions");

const inviteId = "5a000000-0000-4000-8000-0000000000c1";
const form = () => {
  const data = new FormData();
  data.set("id", inviteId);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.eq = [];
  calls.inserted = [];
  calls.deleted = 0;
  calls.results = [];
  membership.current = { role: "owner", shop: { id: "shop-a" } };
  sendInviteEmail.mockResolvedValue("sent");
  // A stand-in for supabase.from(...): every step returns itself, and the
  // end answers with the next queued result.
  from.mockImplementation(() => {
    const query = {
      select: () => query,
      is: () => query,
      single: () => query,
      maybeSingle: () => query,
      insert: (row: unknown) => {
        calls.inserted.push(row);
        return query;
      },
      delete: () => {
        calls.deleted++;
        return query;
      },
      eq: (column: string, value: string) => {
        calls.eq.push([column, value]);
        return query;
      },
      then: (resolve: (v: unknown) => void) =>
        resolve(calls.results.shift() ?? { data: null, error: null }),
    };
    return query;
  });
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

const inviteForm = () => {
  const data = new FormData();
  data.set("shopId", "shop-a");
  data.set("email", "sara@example.com");
  data.set("role", "cashier");
  return data;
};

describe("createInviteAction (T-ACC-16)", () => {
  it("sends the real invite email for the new invite", async () => {
    calls.results = [{ data: { id: inviteId }, error: null }];
    expect(await createInviteAction({}, inviteForm())).toEqual({
      sent: "sara@example.com",
    });
    expect(sendInviteEmail).toHaveBeenCalledWith(
      expect.any(String),
      "https://shop.test",
    );
  });

  it("the 21st invite today: the limit message", async () => {
    calls.results = [
      {
        data: null,
        error: { message: "Daily invite limit reached (20 a day)" },
      },
    ];
    expect(await createInviteAction({}, inviteForm())).toEqual({
      formError: "dailyLimit",
    });
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  it("the email can't be sent: the invite is removed again", async () => {
    calls.results = [{ data: { id: inviteId }, error: null }];
    sendInviteEmail.mockResolvedValue("emailFailed");
    expect(await createInviteAction({}, inviteForm())).toEqual({
      formError: "emailFailed",
    });
    expect(calls.deleted).toBe(1);
  });
});

const resendForm = (shopId = "shop-a") => {
  const data = new FormData();
  data.set("id", inviteId);
  data.set("shopId", shopId);
  return data;
};

describe("resendInviteAction", () => {
  it("a fresh invite (same email and role), emailed; the old one removed", async () => {
    calls.results = [
      { data: { email: "sara@example.com", role: "manager" }, error: null },
      { data: { id: "new-id" }, error: null },
    ];
    expect(await resendInviteAction({}, resendForm())).toEqual({
      resent: "sara@example.com",
    });
    expect(calls.eq).toEqual(
      expect.arrayContaining([
        ["id", inviteId],
        ["shop_id", "shop-a"],
      ]),
    );
    expect(calls.inserted).toEqual([
      expect.objectContaining({
        shop_id: "shop-a",
        email: "sara@example.com",
        role: "manager",
      }),
    ]);
    expect(sendInviteEmail).toHaveBeenCalledOnce();
    expect(calls.deleted).toBe(1);
  });

  it("not an invite of the open shop: not found, nothing sent", async () => {
    calls.results = [{ data: null, error: null }];
    expect(await resendInviteAction({}, resendForm())).toEqual({
      formError: "notFound",
    });
    expect(calls.inserted).toEqual([]);
  });

  it("over the daily limit: the limit message, the old invite stays", async () => {
    calls.results = [
      { data: { email: "sara@example.com", role: "cashier" }, error: null },
      {
        data: null,
        error: { message: "Daily invite limit reached (20 a day)" },
      },
    ];
    expect(await resendInviteAction({}, resendForm())).toEqual({
      formError: "dailyLimit",
    });
    expect(calls.deleted).toBe(0);
  });

  it("a manager, or a page for another shop: refused", async () => {
    expect(await resendInviteAction({}, resendForm("shop-b"))).toEqual({
      formError: "shopChanged",
    });
    membership.current = { role: "manager", shop: { id: "shop-a" } };
    expect(await resendInviteAction({}, resendForm())).toEqual({
      formError: "notAllowed",
    });
    expect(from).not.toHaveBeenCalled();
  });
});

describe("sendFreshLinkAction", () => {
  const tokenForm = (token: string) => {
    const data = new FormData();
    data.set("token", token);
    return data;
  };

  it("emails a fresh link for a still-valid invite", async () => {
    const token = "a".repeat(43);
    expect(await sendFreshLinkAction({}, tokenForm(token))).toEqual({
      sent: true,
    });
    expect(sendInviteEmail).toHaveBeenCalledWith(token, "https://shop.test");
  });

  it("the invite is gone, used or expired: says so", async () => {
    sendInviteEmail.mockResolvedValue("notFound");
    expect(await sendFreshLinkAction({}, tokenForm("a".repeat(43)))).toEqual({
      error: "notFound",
    });
  });

  it("asked again too soon: says so", async () => {
    sendInviteEmail.mockResolvedValue("tooSoon");
    expect(await sendFreshLinkAction({}, tokenForm("a".repeat(43)))).toEqual({
      error: "tooSoon",
    });
  });

  it("not a token we could have made: nothing sent", async () => {
    expect(await sendFreshLinkAction({}, tokenForm("nope"))).toEqual({
      error: "notFound",
    });
    expect(sendInviteEmail).not.toHaveBeenCalled();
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
