import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { fieldErrors } from "@/lib/validation/auth";
import {
  acceptInviteSchema,
  cancelInviteSchema,
  hashInviteToken,
  inviteSchema,
  newInviteToken,
} from "./invites";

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

describe("cancelInviteSchema", () => {
  it("accepts an invite id (a uuid)", () => {
    const id = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    expect(cancelInviteSchema.safeParse({ id }).data).toEqual({ id });
  });

  it.each(["", "abc", "1; drop table invites"])("rejects %j", (id) => {
    expect(cancelInviteSchema.safeParse({ id }).success).toBe(false);
  });
});

describe("acceptInviteSchema", () => {
  it("accepts a token made by newInviteToken", () => {
    const token = newInviteToken();
    expect(acceptInviteSchema.safeParse({ token }).data).toEqual({ token });
  });

  it.each(["", "short", "a".repeat(44), "a".repeat(42) + "/"])(
    "rejects %j",
    (token) => {
      expect(acceptInviteSchema.safeParse({ token }).success).toBe(false);
    },
  );
});
