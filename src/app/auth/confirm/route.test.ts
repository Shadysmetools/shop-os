import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-12 review: the backup link in the confirmation email confirms the
// account, so the "pending email" cookie must go too.
const jar = vi.hoisted(() => new Map<string, string>());
const verifyOtp = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
const afterConfirmed = vi.hoisted(() => vi.fn());
vi.mock("@/lib/signup-guard", () => ({ afterSignUpConfirmed: afterConfirmed }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { verifyOtp } }),
}));

const { GET } = await import("./route");
const { PENDING_EMAIL_COOKIE } =
  await import("@/lib/verify-email/verify-email");

const link = (q: string) =>
  new NextRequest(`http://localhost:3000/auth/confirm?${q}`);

beforeEach(() => {
  jar.clear();
  jar.set(PENDING_EMAIL_COOKIE, '{"email":"a@b.co","sentAt":0}');
});

describe("/auth/confirm", () => {
  it("a good link clears the pending-email cookie", async () => {
    verifyOtp.mockResolvedValue({ data: { user: { id: "u" } }, error: null });
    const res = await GET(link("token_hash=t&type=email&next=/app"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/app");
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
  });

  it("a bad link leaves it (the code screen still works)", async () => {
    verifyOtp.mockResolvedValue({ error: { code: "otp_expired" } });
    await GET(link("token_hash=t&type=email"));
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(true);
  });
});

describe("/auth/confirm and T-ACC-13: sign-up links (type=signup)", () => {
  const user = { id: "user-1", email: "a@b.co" };
  const where = (res: Response) => {
    const to = new URL(res.headers.get("location")!);
    return to.pathname + to.search;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    verifyOtp.mockResolvedValue({ data: { user }, error: null });
  });

  it("this browser signed up with this email: vouched, carry on", async () => {
    afterConfirmed.mockResolvedValue("ok");
    const res = await GET(link("token_hash=t&type=signup&next=/app"));
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), true);
    expect(where(res)).toBe("/app");
  });

  it("no cookie (another device, or a sign-up by someone else): choose", async () => {
    jar.clear();
    afterConfirmed.mockResolvedValue("choose");
    const res = await GET(link("token_hash=t&type=signup&next=/app"));
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), false);
    expect(where(res)).toBe("/reset-password?reason=newAccount");
  });

  it("a cookie for ANOTHER email doesn't vouch", async () => {
    jar.set(PENDING_EMAIL_COOKIE, '{"email":"other@b.co","sentAt":0}');
    afterConfirmed.mockResolvedValue("choose");
    await GET(link("token_hash=t&type=signup&next=/app"));
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), false);
  });

  it("flagged at sign-up: not vouched", async () => {
    jar.set(
      PENDING_EMAIL_COOKIE,
      '{"email":"a@b.co","sentAt":0,"choosePassword":true}',
    );
    afterConfirmed.mockResolvedValue("choose");
    const res = await GET(link("token_hash=t&type=signup&next=/app"));
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), false);
    expect(where(res)).toBe("/reset-password?reason=newAccount");
  });

  it("a staff invitee (no password by design) goes on to the invite", async () => {
    jar.clear();
    afterConfirmed.mockResolvedValue("noPassword");
    const res = await GET(link("token_hash=t&type=signup&next=/invite/abc"));
    expect(where(res)).toBe("/invite/abc");
  });

  it("no password and not an invite: choose", async () => {
    afterConfirmed.mockResolvedValue("noPassword");
    const res = await GET(link("token_hash=t&type=signup&next=/app"));
    expect(where(res)).toBe("/reset-password?reason=newAccount");
  });

  it("an invite link: the check still runs (password replaced), then the invite", async () => {
    jar.clear();
    afterConfirmed.mockResolvedValue("choose");
    const res = await GET(link("token_hash=t&type=signup&next=/invite/abc"));
    expect(afterConfirmed).toHaveBeenCalledWith(expect.anything(), false);
    expect(where(res)).toBe("/invite/abc");
  });

  it("log-in and invite links (type=email) skip the check", async () => {
    const res = await GET(link("token_hash=t&type=email&next=/invite/abc"));
    expect(afterConfirmed).not.toHaveBeenCalled();
    expect(where(res)).toBe("/invite/abc");
  });
});

// T-ACC-16: the login part of an invite email lasts 10 minutes, the invite 7
// days. An old link goes to the invite page, which offers a fresh email.
describe("/auth/confirm: an old invite link", () => {
  it.each(["email", "signup"])(
    "type=%s going to an invite: the invite page, marked expired",
    async (type) => {
      verifyOtp.mockResolvedValue({ error: { code: "otp_expired" } });
      const res = await GET(
        link(`token_hash=t&type=${type}&next=/invite/abc_DEF-123`),
      );
      const to = new URL(res.headers.get("location")!);
      expect(to.pathname).toBe("/invite/abc_DEF-123");
      expect(to.searchParams.get("link")).toBe("expired");
    },
  );

  it("any other old link: log in, as before", async () => {
    verifyOtp.mockResolvedValue({ error: { code: "otp_expired" } });
    const res = await GET(link("token_hash=t&type=email&next=/app"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});
