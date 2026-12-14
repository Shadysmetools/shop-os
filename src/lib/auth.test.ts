import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-12: an account whose email isn't confirmed gets nothing from /app,
// even if it somehow holds a session. Supabase Auth and redirect() are
// replaced; no database.
const session = vi.hoisted(() => ({
  user: null as null | { id: string; email_confirmed_at?: string | null },
}));
const from = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
);

const cookieJar = vi.hoisted(() => ({
  activeShop: undefined as string | undefined,
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "active_shop" && cookieJar.activeShop
        ? { value: cookieJar.activeShop }
        : undefined,
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user } }) },
    from,
  }),
}));

const { getMyMembership, getMyMemberships, isVerified, requireUser } =
  await import("./auth");

const verified = { id: "u1", email_confirmed_at: "2026-12-08T10:00:00Z" };
const unverified = { id: "u2", email_confirmed_at: null };

beforeEach(() => {
  vi.clearAllMocks();
  session.user = null;
  cookieJar.activeShop = undefined;
});

// shop_members rows as the database returns them (oldest first).
const rows = [
  { role: "owner", shop: { id: "shop-a", name: "A" } },
  { role: "cashier", shop: { id: "shop-b", name: "B" } },
];
function membershipsAre(
  data: unknown[] | null,
  error: { code: string; message?: string } | null = null,
) {
  const query = {
    select: () => query,
    eq: () => query,
    order: async () => ({ data, error }),
  };
  from.mockReturnValue(query);
}

describe("isVerified", () => {
  it("true only with a confirmation time", () => {
    expect(isVerified(verified)).toBe(true);
    expect(isVerified(unverified)).toBe(false);
    expect(isVerified({})).toBe(false);
  });
});

describe("requireUser", () => {
  it("logged out -> /login", async () => {
    await expect(requireUser()).rejects.toThrow("REDIRECT /login");
  });

  it("logged in but not confirmed -> /verify-email", async () => {
    session.user = unverified;
    await expect(requireUser()).rejects.toThrow("REDIRECT /verify-email");
  });

  it("confirmed -> the user", async () => {
    session.user = verified;
    await expect(requireUser()).resolves.toBe(verified);
  });
});

describe("getMyMembership", () => {
  it("not confirmed -> no shop, and the database isn't asked", async () => {
    session.user = unverified;
    await expect(getMyMembership()).resolves.toBeNull();
    expect(from).not.toHaveBeenCalled();
  });
});

// T-ACC-15: someone in two shops opens the one in the active_shop cookie.
// (React cache() only remembers inside a server request, so in these tests
// every call asks again and each test's setup applies.)
describe("getMyMembership with two shops", () => {
  it("the cookie's shop, if I'm in it", async () => {
    session.user = verified;
    membershipsAre(rows);
    cookieJar.activeShop = "shop-b";
    expect(await getMyMembership()).toEqual(rows[1]);
    expect(await getMyMemberships()).toEqual(rows);
  });

  it("no choice yet: no shop (the app asks)", async () => {
    session.user = verified;
    membershipsAre(rows);
    expect(await getMyMembership()).toBeNull();
  });

  it("a cookie for a shop I'm no longer in: no shop (the app asks)", async () => {
    session.user = verified;
    membershipsAre(rows);
    cookieJar.activeShop = "shop-gone";
    expect(await getMyMembership()).toBeNull();
  });

  it("one shop: that one, no cookie needed", async () => {
    session.user = verified;
    membershipsAre([rows[0]]);
    expect(await getMyMembership()).toEqual(rows[0]);
  });
});

// "I couldn't read your shops" is not "you have no shop".
describe("the database can't answer", () => {
  it("throws (and logs the code) instead of saying I have no shop", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    session.user = verified;
    membershipsAre(null, { code: "08006" });
    await expect(getMyMemberships()).rejects.toThrow();
    await expect(getMyMembership()).rejects.toThrow();
    expect(log).toHaveBeenCalledWith("getMyMemberships failed", "08006");
    // A network failure has no code, only a message.
    membershipsAre(null, { code: "", message: "fetch failed" });
    await expect(getMyMemberships()).rejects.toThrow();
    expect(log).toHaveBeenCalledWith("getMyMemberships failed", "fetch failed");
    log.mockRestore();
  });

  it("really no shop: still an empty list", async () => {
    session.user = verified;
    membershipsAre([]);
    expect(await getMyMemberships()).toEqual([]);
    expect(await getMyMembership()).toBeNull();
  });
});
