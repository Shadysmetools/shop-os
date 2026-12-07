import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { fieldErrors } from "@/lib/validation/auth";
import { hashInviteToken, inviteSchema, newInviteToken } from "./invites";

describe("invite tokens", () => {
  it("are long, random and safe to put in a URL", () => {
    const a = newInviteToken();
    const b = newInviteToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
  });

  it("are stored as a SHA-256 hash, never as themselves", () => {
    const token = newInviteToken();
    const hash = hashInviteToken(token);
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(hash).not.toContain(token);
  });
});

describe("inviteSchema", () => {
  it("accepts an email with manager or cashier, and lower-cases the email", () => {
    const result = inviteSchema.safeParse({
      email: "  Sara@Example.COM ",
      role: "cashier",
    });
    expect(result.data).toEqual({ email: "sara@example.com", role: "cashier" });
  });

  it("rejects a bad email and the owner role", () => {
    const result = inviteSchema.safeParse({ email: "sara", role: "owner" });
    expect(fieldErrors(result)).toEqual({
      email: "emailInvalid",
      role: "roleInvalid",
    });
  });
});
