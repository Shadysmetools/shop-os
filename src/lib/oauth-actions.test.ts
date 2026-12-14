import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-9: the "Continue with Google" button and the /welcome form, without
// Next or a database. Supabase, headers and redirect() are replaced.
const auth = vi.hoisted(() => ({ signInWithOAuth: vi.fn() }));
const rpc = vi.hoisted(() => vi.fn());
const origin = vi.hoisted(() => ({
  value: "https://shop.test" as string | null,
}));
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
);

vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers(origin.value ? { origin: origin.value } : {}),
}));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth, rpc }),
}));

const { continueWithProviderAction, createMyShopAction } =
  await import("./oauth-actions");

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GOOGLE_SIGN_IN_ENABLED", "true");
  origin.value = "https://shop.test";
  auth.signInWithOAuth.mockResolvedValue({
    data: { url: "https://supabase.test/auth/v1/authorize?provider=google" },
    error: null,
  });
  rpc.mockResolvedValue({ data: "new-shop-id", error: null });
});

describe("continueWithProviderAction", () => {
  it("sends me to Google, coming back to /auth/callback with the page I came from", async () => {
    await expect(
      continueWithProviderAction(form({ provider: "google", from: "signup" })),
    ).rejects.toThrow(
      "REDIRECT https://supabase.test/auth/v1/authorize?provider=google",
    );
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: "https://shop.test/auth/callback?from=signup" },
    });
  });

  it("an unknown 'from' counts as log in", async () => {
    await expect(
      continueWithProviderAction(
        form({ provider: "google", from: "https://evil.test" }),
      ),
    ).rejects.toThrow("REDIRECT");
    expect(auth.signInWithOAuth.mock.calls[0][0].options.redirectTo).toBe(
      "https://shop.test/auth/callback?from=login",
    );
  });

  it("Google switched off: a form sent by hand (or a page opened before) gets a message, nothing is called", async () => {
    vi.stubEnv("GOOGLE_SIGN_IN_ENABLED", "");
    await expect(
      continueWithProviderAction(form({ provider: "google", from: "signup" })),
    ).rejects.toThrow("REDIRECT /signup?oauth=oauthFailed");
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("a provider without a button is refused, nothing is called", async () => {
    await expect(
      continueWithProviderAction(form({ provider: "github", from: "login" })),
    ).rejects.toThrow("REDIRECT /login?oauth=oauthFailed");
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("Supabase refuses: back to the page with a message", async () => {
    auth.signInWithOAuth.mockResolvedValue({
      data: { url: null },
      error: { code: "validation_failed" },
    });
    await expect(
      continueWithProviderAction(form({ provider: "google", from: "signup" })),
    ).rejects.toThrow("REDIRECT /signup?oauth=oauthFailed");
  });

  it("no Origin header (can't build the way back): a message, not a broken link", async () => {
    origin.value = null;
    await expect(
      continueWithProviderAction(form({ provider: "google", from: "login" })),
    ).rejects.toThrow("REDIRECT /login?oauth=oauthFailed");
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });
});

describe("createMyShopAction (/welcome)", () => {
  it("creates the shop and opens /app", async () => {
    await expect(
      createMyShopAction({}, form({ shopName: "  Google Shop " })),
    ).rejects.toThrow("REDIRECT /app");
    expect(rpc).toHaveBeenCalledWith("create_my_shop", {
      p_name: "Google Shop",
    });
  });

  it("an empty or too-long name: the field says why, nothing is called", async () => {
    expect(await createMyShopAction({}, form({ shopName: " " }))).toEqual({
      errors: { shopName: "shopNameRequired" },
      values: { shopName: " " },
    });
    expect(
      (await createMyShopAction({}, form({ shopName: "x".repeat(101) })))
        .errors,
    ).toEqual({ shopName: "shopNameTooLong" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("I already have a shop (P0001, e.g. a second tab): just open /app", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001" } });
    await expect(
      createMyShopAction({}, form({ shopName: "Again" })),
    ).rejects.toThrow("REDIRECT /app");
  });

  it("anything else: a general message, the name kept", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "500" } });
    expect(await createMyShopAction({}, form({ shopName: "Mine" }))).toEqual({
      formError: "generic",
      values: { shopName: "Mine" },
    });
  });
});
