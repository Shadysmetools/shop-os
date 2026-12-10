import { describe, expect, it } from "vitest";

import en from "../../../messages/en.json";
import { signUpErrorKey, updatePasswordErrorKey } from "./auth-errors";

// T-ACC-11 (found in the Dec 1 production test): Supabase error codes from
// sign-up become our own translated messages. Supabase's text never
// reaches the browser.
describe("signUpErrorKey", () => {
  it("1. an email Supabase rejects shows on the email field", () => {
    expect(signUpErrorKey("email_address_invalid")).toEqual({
      field: "email",
      key: "emailRejected",
    });
  });

  it("2. the email rate limit has its own message", () => {
    expect(signUpErrorKey("over_email_send_rate_limit")).toEqual({
      key: "tooManySignUps",
    });
  });

  it("3. any other error stays generic, including unknown or missing codes", () => {
    for (const code of ["unexpected_failure", "weak_password", "", undefined]) {
      expect(signUpErrorKey(code), String(code)).toEqual({ key: "generic" });
    }
  });

  it("keeps the existing 'email already registered' mapping", () => {
    expect(signUpErrorKey("user_already_exists")).toEqual({
      key: "emailTaken",
    });
    expect(signUpErrorKey("email_exists")).toEqual({ key: "emailTaken" });
  });

  it("every key it can return has a message", () => {
    for (const key of [
      "emailRejected",
      "tooManySignUps",
      "emailTaken",
      "generic",
    ]) {
      expect(en.Auth.errors, key).toHaveProperty(key);
    }
  });
});

// T-ACC-8: errors when saving the new password on /reset-password.
describe("updatePasswordErrorKey", () => {
  it("the same password as before asks for a different one", () => {
    expect(updatePasswordErrorKey("same_password")).toBe("samePassword");
  });

  it("a password Supabase finds weak uses the 8-character message", () => {
    expect(updatePasswordErrorKey("weak_password")).toBe("passwordTooShort");
  });

  it("anything else stays generic", () => {
    for (const code of ["unexpected_failure", "", undefined]) {
      expect(updatePasswordErrorKey(code), String(code)).toBe("generic");
    }
  });

  it("every key it can return has a message", () => {
    for (const key of ["samePassword", "passwordTooShort", "generic"]) {
      expect(en.Auth.errors, key).toHaveProperty(key);
    }
  });
});
