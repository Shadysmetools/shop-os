import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-12: the two Server Actions on /verify-email, without Next or a
// database. Supabase Auth, the cookie jar and redirect() are replaced.
const jar = vi.hoisted(() => new Map<string, string>());
const cookieOptions = vi.hoisted(() => ({ last: undefined as unknown }));
const auth = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  resend: vi.fn(),
}));
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
);

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string, options: unknown) => {
      jar.set(name, value);
      cookieOptions.last = options;
    },
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({ redirect }));
const afterConfirmed = vi.hoisted(() => vi.fn());
vi.mock("@/lib/signup-guard", () => ({ afterSignUpConfirmed: afterConfirmed }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth }),
}));

const { verifyEmailAction, resendCodeAction } =
  await import("./verify-email-actions");
const { PENDING_EMAIL_COOKIE } = await import("./verify-email/verify-email");

const email = "new-owner@example.com";
const codeForm = (code: string) => {
  const data = new FormData();
  data.set("code", code);
  return data;
};
const pending = () => JSON.parse(jar.get(PENDING_EMAIL_COOKIE) ?? "null");

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  jar.set(PENDING_EMAIL_COOKIE, JSON.stringify({ email, sentAt: 0 }));
  auth.verifyOtp.mockResolvedValue({
    data: { user: { id: "user-1", email } },
    error: null,
  });
  afterConfirmed.mockResolvedValue("ok");
  auth.resend.mockResolvedValue({ error: null });
});

describe("verifyEmailAction", () => {
  it("checks the code for the email in the cookie, then opens /app", async () => {
    await expect(verifyEmailAction({}, codeForm("١٢٣ ٤٥٦"))).rejects.toThrow(
      "REDIRECT /app",
    );
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email,
      token: "123456",
      type: "signup",
    });
    // Done with it: the cookie is removed.
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
  });

  it("a code that isn't 6 digits never reaches Supabase", async () => {
    const state = await verifyEmailAction({}, codeForm("12345"));
    expect(state.errors).toEqual({ code: "codeInvalid" });
    expect(state.values).toEqual({ code: "12345" });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("a wrong or expired code: our message, the cookie stays", async () => {
    auth.verifyOtp.mockResolvedValue({ error: { code: "otp_expired" } });
    const state = await verifyEmailAction({}, codeForm("000000"));
    expect(state.formError).toBe("codeWrong");
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(true);
  });

  it("no pending email (cookie gone or edited): back to /login", async () => {
    jar.set(PENDING_EMAIL_COOKIE, "edited");
    await expect(verifyEmailAction({}, codeForm("123456"))).rejects.toThrow(
      "REDIRECT /login",
    );
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });
});

describe("resendCodeAction", () => {
  it("sends a new code and restarts the countdown", async () => {
    const before = Date.now();
    const state = await resendCodeAction();
    expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email });
    expect(state.resent).toBe(true);
    expect(state.sentAt).toBeGreaterThanOrEqual(before);
    expect(pending()).toEqual({ email, sentAt: state.sentAt });
  });

  it("refuses before 60 seconds have passed, without asking Supabase", async () => {
    const sentAt = Date.now() - 10_000;
    jar.set(PENDING_EMAIL_COOKIE, JSON.stringify({ email, sentAt }));
    const state = await resendCodeAction();
    expect(state.formError).toBe("tooManyCodes");
    expect(state.sentAt).toBe(sentAt);
    expect(auth.resend).not.toHaveBeenCalled();
  });

  it("Supabase's rate limit: our message, the countdown restarts", async () => {
    auth.resend.mockResolvedValue({
      error: { code: "over_email_send_rate_limit" },
    });
    const state = await resendCodeAction();
    expect(state.formError).toBe("tooManyCodes");
    expect(state.resent).toBeUndefined();
    expect(pending().sentAt).toBe(state.sentAt);
  });

  it("no pending email: back to /login", async () => {
    jar.clear();
    await expect(resendCodeAction()).rejects.toThrow("REDIRECT /login");
    expect(auth.resend).not.toHaveBeenCalled();
  });

  it("the cookie is http-only and short-lived", async () => {
    await resendCodeAction();
    expect(cookieOptions.last).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
  });
});

describe("must choose a password (T-ACC-13)", () => {
  it("vouched by this browser and a password: /app", async () => {
    await expect(verifyEmailAction({}, codeForm("123456"))).rejects.toThrow(
      "REDIRECT /app",
    );
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), true);
  });

  it.each(["choose", "noPassword"])(
    "the server says %s: choose a password instead of /app",
    async (result) => {
      afterConfirmed.mockResolvedValue(result);
      await expect(verifyEmailAction({}, codeForm("123456"))).rejects.toThrow(
        "REDIRECT /reset-password?reason=newAccount",
      );
      expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
    },
  );

  it("flagged at sign-up: not vouched", async () => {
    jar.set(
      PENDING_EMAIL_COOKIE,
      JSON.stringify({ email, sentAt: 0, choosePassword: true }),
    );
    afterConfirmed.mockResolvedValue("choose");
    await expect(verifyEmailAction({}, codeForm("123456"))).rejects.toThrow(
      "REDIRECT /reset-password?reason=newAccount",
    );
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), false);
  });

  it("a resend keeps the flag", async () => {
    jar.set(
      PENDING_EMAIL_COOKIE,
      JSON.stringify({ email, sentAt: 0, choosePassword: true }),
    );
    await resendCodeAction();
    expect(pending().choosePassword).toBe(true);
  });
});
