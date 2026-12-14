import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-12 review: log in / log out and the "pending email" cookie, without
// Next or a database. Supabase Auth, cookies and redirect() are replaced.
const jar = vi.hoisted(() => new Map<string, string>());
const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  signInWithPassword: vi.fn(),
  resend: vi.fn(),
  signOut: vi.fn(),
  signUp: vi.fn(),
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
const guard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/signup-guard", () => ({ guardRepeatSignUp: guard }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth }),
}));

const { logInAction, logOutAction, signUpAction } =
  await import("./auth-actions");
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
  auth.getUser.mockResolvedValue({ data: { user: null } });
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

// The form was left open in one tab and I logged in from another.
it("signing up while logged in opens my shop, no second account", async () => {
  auth.getUser.mockResolvedValue({
    data: { user: { id: "me", email_confirmed_at: "2026-01-01" } },
  });
  await expect(signUpAction({}, loginForm())).rejects.toThrow("REDIRECT /app");
  expect(auth.signUp).not.toHaveBeenCalled();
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

describe("sign up and an earlier unconfirmed account (T-ACC-13)", () => {
  const signUpForm = () => {
    const data = loginForm();
    data.set("fullName", "Real Owner");
    data.set("shopName", "Real Shop");
    return data;
  };
  const userId = "11111111-1111-4111-8111-111111111111";
  const pendingCookie = () => JSON.parse(jar.get(PENDING_EMAIL_COOKIE)!);

  beforeEach(() => {
    auth.signUp.mockResolvedValue({
      data: { user: { id: userId, identities: [{}] }, session: null },
      error: null,
    });
  });

  it("checks the typed password against the account", async () => {
    guard.mockResolvedValue("theirs");
    await expect(signUpAction({}, signUpForm())).rejects.toThrow(
      "REDIRECT /verify-email",
    );
    expect(guard).toHaveBeenCalledWith(email, "a-good-password-1", userId);
    expect(pendingCookie().choosePassword).toBeUndefined();
  });

  it.each(["wiped", "notWiped"])(
    "not theirs (%s): must choose a password after the code",
    async (result) => {
      guard.mockResolvedValue(result);
      await expect(signUpAction({}, signUpForm())).rejects.toThrow(
        "REDIRECT /verify-email",
      );
      expect(pendingCookie().choosePassword).toBe(true);
    },
  );

  it("an email that already has a confirmed account is never touched", async () => {
    auth.signUp.mockResolvedValue({
      data: { user: { id: userId, identities: [] }, session: null },
      error: null,
    });
    const state = await signUpAction({}, signUpForm());
    expect(state.formError).toBe("emailTaken");
    expect(guard).not.toHaveBeenCalled();
  });
});

// T-ACC-17: a sign-up must end on the code screen or on a clear message,
// never on a silent form.
describe("sign up always answers (T-ACC-17)", () => {
  const form = () => {
    const data = loginForm();
    data.set("fullName", "Real Owner");
    data.set("shopName", "Real Shop");
    return data;
  };

  it("an address Supabase refuses: message on the email field", async () => {
    auth.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { code: "email_address_invalid" },
    });
    const state = await signUpAction({}, form());
    expect(state.errors).toEqual({ email: "emailRejected" });
    expect(state.values?.email).toBe(email);
  });

  it("Supabase unreachable (throws): generic message, not a silent 200", async () => {
    auth.signUp.mockRejectedValue(new TypeError("fetch failed"));
    const state = await signUpAction({}, form());
    expect(state.formError).toBe("generic");
    expect(state.values?.email).toBe(email);
  });

  it("an answer with no user and no error: generic message", async () => {
    auth.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: null,
    });
    const state = await signUpAction({}, form());
    expect(state.formError).toBe("generic");
  });

  it("the password check failing still opens the code screen, safely", async () => {
    auth.signUp.mockResolvedValue({
      data: { user: { id: "u1", identities: [{}] }, session: null },
      error: null,
    });
    guard.mockRejectedValue(new Error("network"));
    await expect(signUpAction({}, form())).rejects.toThrow(
      "REDIRECT /verify-email",
    );
    expect(JSON.parse(jar.get(PENDING_EMAIL_COOKIE)!).choosePassword).toBe(
      true,
    );
  });
});
