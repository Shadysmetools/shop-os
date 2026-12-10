import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-9: the way back from Google, with Supabase replaced (a real code
// needs a real Google account). e2e/google-sign-in.spec.ts covers cancel
// and a bad code in a real browser.
const exchange = vi.hoisted(() => vi.fn());
const memberCount = vi.hoisted(() => ({ count: 0, error: null as unknown }));
const updateUser = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { exchangeCodeForSession: exchange, updateUser, signOut },
    from: () => ({
      select: () => ({ eq: async () => memberCount }),
    }),
  }),
}));

const { GET } = await import("./route");

const call = async (query: string) => {
  const response = await GET(
    new NextRequest(`https://shop.test/auth/callback?${query}`),
  );
  return (
    new URL(response.headers.get("location")!).pathname +
    new URL(response.headers.get("location")!).search
  );
};
const justNow = new Date().toISOString();
const googleUser = {
  id: "user-1",
  email_confirmed_at: justNow,
  identities: [{ provider: "google", created_at: justNow }],
};

beforeEach(() => {
  vi.clearAllMocks();
  memberCount.count = 0;
  memberCount.error = null;
  exchange.mockResolvedValue({ data: { user: googleUser }, error: null });
  updateUser.mockResolvedValue({ error: null });
  signOut.mockResolvedValue({ error: null });
});

describe("/auth/callback", () => {
  it("a first Google sign-in with no shop: /welcome to name it", async () => {
    expect(await call("code=abc&from=signup")).toBe("/welcome");
    expect(exchange).toHaveBeenCalledWith("abc");
  });

  it("already in a shop: /app", async () => {
    memberCount.count = 1;
    expect(await call("code=abc&from=login")).toBe("/app");
  });

  it("can't tell whether I have a shop: /app (never offer a second shop by mistake)", async () => {
    memberCount.error = { code: "500" };
    expect(await call("code=abc")).toBe("/app");
  });

  it("a Google-only account: no password to guard", async () => {
    await call("code=abc");
    expect(updateUser).not.toHaveBeenCalled();
  });

  const linkedToUnconfirmed = () =>
    exchange.mockResolvedValue({
      data: {
        user: {
          ...googleUser,
          identities: [
            { provider: "email", created_at: "2026-12-01T00:00:00Z" },
            { provider: "google", created_at: justNow },
          ],
        },
      },
      error: null,
    });

  it("linked to an email account that was never confirmed before: its password is replaced", async () => {
    linkedToUnconfirmed();
    memberCount.count = 1;
    expect(await call("code=abc")).toBe("/app");
    const { password } = updateUser.mock.calls[0][0];
    expect(password).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("the replace fails: not let in (logged out, back with a message)", async () => {
    linkedToUnconfirmed();
    updateUser.mockResolvedValue({ error: { code: "500" } });
    expect(await call("code=abc&from=signup")).toBe(
      "/signup?oauth=oauthFailed",
    );
    expect(signOut).toHaveBeenCalled();
  });

  it("the replace throws (network): not let in either", async () => {
    linkedToUnconfirmed();
    updateUser.mockRejectedValue(new Error("offline"));
    expect(await call("code=abc&from=login")).toBe("/login?oauth=oauthFailed");
    expect(signOut).toHaveBeenCalled();
  });

  it("a bad or used code: back where I came from, with a message", async () => {
    exchange.mockResolvedValue({
      data: { user: null },
      error: { code: "pkce_code_verifier_not_found" },
    });
    expect(await call("code=old&from=signup")).toBe(
      "/signup?oauth=oauthFailed",
    );
  });

  it("cancelled on Google's screen", async () => {
    expect(await call("error=access_denied&from=signup")).toBe(
      "/signup?oauth=oauthCancelled",
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it("'from' can only be login or signup (no way to send me elsewhere)", async () => {
    expect(await call("error=x&from=https://evil.test")).toBe(
      "/login?oauth=oauthFailed",
    );
  });
});
