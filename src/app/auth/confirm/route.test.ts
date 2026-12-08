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
    verifyOtp.mockResolvedValue({ error: null });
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

describe("/auth/confirm and T-ACC-13", () => {
  it("a good link for an account that must choose a password goes there", async () => {
    jar.set(
      PENDING_EMAIL_COOKIE,
      '{"email":"a@b.co","sentAt":0,"choosePassword":true}',
    );
    verifyOtp.mockResolvedValue({ error: null });
    const res = await GET(link("token_hash=t&type=email&next=/app"));
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname + to.search).toBe("/reset-password?reason=newAccount");
    expect(jar.has(PENDING_EMAIL_COOKIE)).toBe(false);
  });
});
