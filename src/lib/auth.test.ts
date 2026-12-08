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

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user } }) },
    from,
  }),
}));

const { getMyMembership, isVerified, requireUser } = await import("./auth");

const verified = { id: "u1", email_confirmed_at: "2026-12-08T10:00:00Z" };
const unverified = { id: "u2", email_confirmed_at: null };

beforeEach(() => {
  vi.clearAllMocks();
  session.user = null;
});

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
