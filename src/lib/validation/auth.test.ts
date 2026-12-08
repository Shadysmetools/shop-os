import { describe, expect, it } from "vitest";

import en from "../../../messages/en.json";
import {
  fieldErrors,
  forgotPasswordSchema,
  logInSchema,
  resetPasswordSchema,
  signUpSchema,
} from "./auth";

const good = {
  fullName: "Ahmed Ali",
  shopName: "Ahmed Mobile",
  email: "ahmed@example.com",
  password: "a-good-password-1",
};

describe("signUpSchema", () => {
  it("accepts a normal sign-up and trims spaces", () => {
    const result = signUpSchema.safeParse({
      ...good,
      shopName: "  Ahmed Mobile  ",
      email: " ahmed@example.com ",
    });
    expect(result.success).toBe(true);
    expect(result.data?.shopName).toBe("Ahmed Mobile");
    expect(result.data?.email).toBe("ahmed@example.com");
  });

  it("names each problem with a translation key", () => {
    const result = signUpSchema.safeParse({
      fullName: " ",
      shopName: "x".repeat(101),
      email: "not-an-email",
      password: "short",
    });
    expect(fieldErrors(result)).toEqual({
      fullName: "fullNameRequired",
      shopName: "shopNameTooLong",
      email: "emailInvalid",
      password: "passwordTooShort",
    });
  });

  it("allows Arabic names", () => {
    const result = signUpSchema.safeParse({
      ...good,
      fullName: "أحمد علي",
      shopName: "محل أحمد للموبايلات",
    });
    expect(result.success).toBe(true);
  });

  it("rejects passwords longer than 72 characters (Supabase's limit)", () => {
    const result = signUpSchema.safeParse({
      ...good,
      password: "p".repeat(73),
    });
    expect(fieldErrors(result)).toEqual({ password: "passwordTooLong" });
  });
});

describe("logInSchema", () => {
  it("needs an email and a password", () => {
    const result = logInSchema.safeParse({ email: "", password: "" });
    expect(fieldErrors(result)).toEqual({
      email: "emailInvalid",
      password: "passwordRequired",
    });
  });
});

// T-ACC-8: forgot password. Same email rule as log in, same 8-72 password
// rule as sign-up.
describe("forgotPasswordSchema", () => {
  it("refuses a bad email", () => {
    const result = forgotPasswordSchema.safeParse({ email: "nope" });
    expect(fieldErrors(result)).toEqual({ email: "emailInvalid" });
  });

  it("trims the email", () => {
    const result = forgotPasswordSchema.safeParse({ email: " a@b.co " });
    expect(result.success && result.data.email).toBe("a@b.co");
  });
});

describe("resetPasswordSchema", () => {
  const check = (password: string) =>
    fieldErrors(resetPasswordSchema.safeParse({ password }));

  it("needs 8 to 72 characters, like sign-up", () => {
    expect(check("a".repeat(7))).toEqual({ password: "passwordTooShort" });
    expect(check("a".repeat(8))).toEqual({});
    expect(check("a".repeat(72))).toEqual({});
    expect(check("a".repeat(73))).toEqual({ password: "passwordTooLong" });
  });
});

describe("error keys", () => {
  it("every key the schemas can return has a message", () => {
    const keys = [
      "fullNameRequired",
      "fullNameTooLong",
      "shopNameRequired",
      "shopNameTooLong",
      "emailInvalid",
      "passwordTooShort",
      "passwordTooLong",
      "passwordRequired",
      "emailTaken",
      "wrongCredentials",
      "codeInvalid",
      "codeWrong",
      "tooManyTries",
      "tooManyCodes",
      "generic",
    ];
    for (const key of keys) {
      expect(en.Auth.errors, key).toHaveProperty(key);
    }
  });
});
