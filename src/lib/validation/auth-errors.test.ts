import { describe, expect, it } from "vitest";

import en from "../../../messages/en.json";
import { signUpErrorKey } from "./auth-errors";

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
