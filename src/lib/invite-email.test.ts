import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-16: every invite email (new invite, resend, fresh link) goes through
// sendInviteEmail. It asks the database what the email should say, then
// Supabase sends the magic link with those details. supabase-js is replaced.
const rpc = vi.hoisted(() => vi.fn());
const signInWithOtp = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ rpc, auth: { signInWithOtp } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  supabaseEnv: () => ({ url: "http://db.test", key: "publishable" }),
}));

const { sendInviteEmail } = await import("./invite-email");

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({
    data: [
      {
        email: "sara@example.com",
        shop_name: "Ahmed Mobile",
        role: "manager",
        invited_by: "Ahmed Ali",
      },
    ],
    error: null,
  });
  signInWithOtp.mockResolvedValue({ error: null });
});

describe("sendInviteEmail", () => {
  it("sends the invite link with who, which shop and which role", async () => {
    expect(await sendInviteEmail("tok", "https://shop.test")).toBe("sent");
    expect(rpc).toHaveBeenCalledWith("invite_email", { p_token: "tok" });
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "sara@example.com",
      options: {
        shouldCreateUser: true,
        emailRedirectTo: "https://shop.test/invite/tok",
        data: {
          invite_shop: "Ahmed Mobile",
          invite_by: "Ahmed Ali",
          invite_role_en: "Manager",
          invite_role_ar: "مدير المحل",
        },
      },
    });
  });

  it("no valid invite for the link: nothing sent", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await sendInviteEmail("tok", "https://shop.test")).toBe("notFound");
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("Supabase can't send: says so", async () => {
    signInWithOtp.mockResolvedValue({ error: { message: "rate limit" } });
    expect(await sendInviteEmail("tok", "https://shop.test")).toBe(
      "emailFailed",
    );
  });

  it.each([
    ["Too soon: one invite email a minute", "tooSoon"],
    ["Too many emails for this invite", "tooMany"],
  ])("the database refuses (%s): says which", async (message, result) => {
    rpc.mockResolvedValue({ data: null, error: { message } });
    expect(await sendInviteEmail("tok", "https://shop.test")).toBe(result);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });
});
