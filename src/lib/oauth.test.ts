import { describe, expect, it } from "vitest";

import { callbackErrorKey, oauthFrom, passwordUnproven } from "./oauth";

// T-ACC-9: the small rules of "Continue with Google".

const now = Date.parse("2026-12-10T12:00:00Z");
const at = (secondsAgo: number) =>
  new Date(now - secondsAgo * 1000).toISOString();
const identity = (provider: string, secondsAgo: number) => ({
  provider,
  created_at: at(secondsAgo),
});

describe("passwordUnproven: after a Google sign-in, may someone else know this account's password?", () => {
  it("a Google-only account has no password: nothing to do", () => {
    expect(
      passwordUnproven(
        { email_confirmed_at: at(5), identities: [identity("google", 5)] },
        now,
      ),
    ).toBe(false);
  });

  it("email confirmed long before Google was linked: the owner's own password, keep it", () => {
    expect(
      passwordUnproven(
        {
          email_confirmed_at: at(86_400),
          identities: [identity("email", 90_000), identity("google", 3)],
        },
        now,
      ),
    ).toBe(false);
  });

  it("email confirmed only by this Google link (never by the code): replace the password", () => {
    expect(
      passwordUnproven(
        {
          email_confirmed_at: at(3),
          identities: [identity("email", 3_600), identity("google", 3)],
        },
        now,
      ),
    ).toBe(true);
  });

  it("email still not confirmed at all: replace the password", () => {
    expect(
      passwordUnproven(
        {
          email_confirmed_at: undefined,
          identities: [identity("email", 3_600), identity("google", 3)],
        },
        now,
      ),
    ).toBe(true);
  });

  it("only right after the FIRST link: later Google logins never touch a password the owner set since", () => {
    expect(
      passwordUnproven(
        {
          email_confirmed_at: at(86_400),
          identities: [identity("email", 90_000), identity("google", 86_400)],
        },
        now,
      ),
    ).toBe(false);
  });
});

describe("oauthFrom", () => {
  it.each([
    ["signup", "signup"],
    ["login", "login"],
    ["anything-else", "login"],
    [null, "login"],
  ])("%j → %j", (value, expected) => {
    expect(oauthFrom(value)).toBe(expected);
  });
});

describe("callbackErrorKey", () => {
  it("cancelled on Google's screen", () => {
    expect(callbackErrorKey("access_denied")).toBe("oauthCancelled");
  });
  it("anything else", () => {
    expect(callbackErrorKey("server_error")).toBe("oauthFailed");
    expect(callbackErrorKey(null)).toBe("oauthFailed");
  });
});
