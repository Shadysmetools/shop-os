import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-12 review: log in / log out and the "pending email" cookie, without
// Next or a database. Supabase Auth, cookies and redirect() are replaced.
const jar = vi.hoisted(() => new Map<string, string>());
const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  resend: vi.fn(),
  signOut: vi.fn(),
}));
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
);

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth }),
}));

const { logInAction, logOutAction } = await import("./auth-actions");
const { PENDING_EMAIL_COOKIE } = await import("./verify-email/verify-email");

const email = "owner@example.com";
const loginForm = () => {
  const data = new FormData();
  data.set("email", email);
  data.set("password", "a-good-password-1");
  return data;
};
const oldCookie = JSON.stringify({ email: "old@example.com", sentAt: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  auth.signInWithPassword.mockResolvedValue({ error: null });
  auth.resend.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
});

describe("an old pending-email cookie is cleared", () => {
  it("on log out", async () => {
    jar.set(PENDING_EMAIL_COOKIE, oldCookie);
    await expect(logOutAction()).rejects.toThrow("REDIRECT /login");
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
  });

  it("on a successful log in", async () => {
    jar.set(PENDING_EMAIL_COOKIE, oldCookie);
    await expect(logInAction({}, loginForm())).rejects.toThrow("REDIRECT /app");
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
  });
});

describe("logging in before confirming", () => {
  const unconfirmed = { error: { code: "email_not_confirmed" } };

  it("sends a new code and opens the code screen", async () => {
    auth.signInWithPassword.mockResolvedValue(unconfirmed);
    await expect(logInAction({}, loginForm())).rejects.toThrow(
      "REDIRECT /verify-email",
    );
    expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email });
    expect(JSON.parse(jar.get(PENDING_EMAIL_COOKIE)!).email).toBe(email);
  });

  it("Supabase's per-email wait: a code went out moments ago, open the screen", async () => {
    auth.signInWithPassword.mockResolvedValue(unconfirmed);
    auth.resend.mockResolvedValue({
      error: { code: "over_email_send_rate_limit" },
    });
    await expect(logInAction({}, loginForm())).rejects.toThrow(
      "REDIRECT /verify-email",
    );
  });

  it("any other failure: no email went out, say so on the login form", async () => {
    auth.signInWithPassword.mockResolvedValue(unconfirmed);
    auth.resend.mockResolvedValue({ error: { code: "unexpected_failure" } });
    const state = await logInAction({}, loginForm());
    expect(state.formError).toBe("generic");
    expect(state.values).toEqual({ email });
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
  });
});
