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

const { afterSignUpConfirmed, guardRepeatSignUp } =
  await import("./signup-guard");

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

// T-ACC-13 review: right after a SIGN-UP confirmation (code or link), with
// the person's OWN session, decide whether they must choose a password.
describe("afterSignUpConfirmed", () => {
  const own = {
    rpc: vi.fn(),
    auth: { updateUser: vi.fn() },
  };
  const hasPassword = (value: boolean) =>
    own.rpc.mockResolvedValue({ data: value, error: null });
  const check = (vouched: boolean) =>
    afterSignUpConfirmed(own as never, vouched);

  beforeEach(() => {
    own.rpc.mockReset();
    own.auth.updateUser.mockReset().mockResolvedValue({ error: null });
  });

  it("a password this browser typed and the guard approved: keep going", async () => {
    hasPassword(true);
    await expect(check(true)).resolves.toBe("ok");
    expect(own.rpc).toHaveBeenCalledWith("my_password_is_set");
    expect(own.auth.updateUser).not.toHaveBeenCalled();
  });

  it("a password nobody here vouched for: replaced (own session), then choose", async () => {
    hasPassword(true);
    await expect(check(false)).resolves.toBe("choose");
    const [attrs] = own.auth.updateUser.mock.calls[0];
    expect(attrs.password.length).toBeGreaterThanOrEqual(40);
    expect(attrs.password.length).toBeLessThanOrEqual(72);
  });

  it("a fresh random password every time", async () => {
    hasPassword(true);
    await check(false);
    await check(false);
    const [a, b] = own.auth.updateUser.mock.calls.map((c) => c[0].password);
    expect(a).not.toBe(b);
  });

  it("no password: says so, nothing to replace", async () => {
    hasPassword(false);
    await expect(check(true)).resolves.toBe("noPassword");
    expect(own.auth.updateUser).not.toHaveBeenCalled();
  });

  it("the check fails: replace anyway, then choose (and log)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    own.rpc.mockResolvedValue({ data: null, error: { code: "unexpected" } });
    await expect(check(true)).resolves.toBe("choose");
    expect(own.auth.updateUser).toHaveBeenCalled();
  });
});
