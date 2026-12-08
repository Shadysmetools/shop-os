import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-13: a repeat sign-up for an unconfirmed email whose password is
// different must wipe the earlier password at once. Supabase is replaced.
const plain = vi.hoisted(() => ({ signInWithPassword: vi.fn() }));
const rpc = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() =>
  vi.fn((_url: string, key: string) =>
    key === "secret-key"
      ? { rpc }
      : { auth: { signInWithPassword: plain.signInWithPassword } },
  ),
);
vi.mock("@supabase/supabase-js", () => ({ createClient }));

const { guardRepeatSignUp } = await import("./signup-guard");

const email = "owner@example.com";
const userId = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("SUPABASE_SECRET_KEY", "secret-key");
  rpc.mockResolvedValue({ data: true, error: null });
});

describe("guardRepeatSignUp", () => {
  it("the typed password is the account's: nothing to do", async () => {
    plain.signInWithPassword.mockResolvedValue({
      error: { code: "email_not_confirmed" },
    });
    await expect(
      guardRepeatSignUp(email, "typed-pass-1", userId),
    ).resolves.toBe("theirs");
    expect(plain.signInWithPassword).toHaveBeenCalledWith({
      email,
      password: "typed-pass-1",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a different password: the old one is wiped at once", async () => {
    plain.signInWithPassword.mockResolvedValue({
      error: { code: "invalid_credentials" },
    });
    await expect(
      guardRepeatSignUp(email, "typed-pass-1", userId),
    ).resolves.toBe("wiped");
    expect(rpc).toHaveBeenCalledWith("wipe_unconfirmed_password", {
      p_user_id: userId,
    });
  });

  it("the account got confirmed meanwhile: nothing wiped", async () => {
    plain.signInWithPassword.mockResolvedValue({
      error: { code: "invalid_credentials" },
    });
    rpc.mockResolvedValue({ data: false, error: null });
    await expect(
      guardRepeatSignUp(email, "typed-pass-1", userId),
    ).resolves.toBe("notWiped");
  });

  it("any other answer (e.g. a rate limit) is treated as not theirs", async () => {
    plain.signInWithPassword.mockResolvedValue({
      error: { code: "over_request_rate_limit" },
    });
    await expect(
      guardRepeatSignUp(email, "typed-pass-1", userId),
    ).resolves.toBe("wiped");
  });

  it("the wipe fails: says so and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    plain.signInWithPassword.mockResolvedValue({
      error: { code: "invalid_credentials" },
    });
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    await expect(
      guardRepeatSignUp(email, "typed-pass-1", userId),
    ).resolves.toBe("notWiped");
    expect(log).toHaveBeenCalled();
    // Never logs the email or the password.
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/owner@|typed-pass/);
  });

  it("no secret key on the server: says so and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    plain.signInWithPassword.mockResolvedValue({
      error: { code: "invalid_credentials" },
    });
    await expect(
      guardRepeatSignUp(email, "typed-pass-1", userId),
    ).resolves.toBe("notWiped");
    expect(rpc).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });
});
