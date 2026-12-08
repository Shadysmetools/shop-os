import { describe, expect, it } from "vitest";

import {
  codeSchema,
  RESEND_WAIT_SECONDS,
  readPendingEmail,
  resendErrorKey,
  secondsUntilResend,
  verifyErrorKey,
  writePendingEmail,
} from "./verify-email";

// T-ACC-12: the 6-digit code screen (/verify-email).

describe("codeSchema", () => {
  it("accepts 6 digits", () => {
    expect(codeSchema.parse({ code: "123456" })).toEqual({ code: "123456" });
  });

  it("drops spaces and dashes people type or paste", () => {
    expect(codeSchema.parse({ code: " 123 456 " }).code).toBe("123456");
    expect(codeSchema.parse({ code: "123-456" }).code).toBe("123456");
  });

  it("turns Arabic-Indic digits into Western ones", () => {
    const arabic = "١٢٣٤٥٦";
    expect(codeSchema.parse({ code: arabic }).code).toBe("123456");
    const persian = "۱۲۳۴۵۶";
    expect(codeSchema.parse({ code: persian }).code).toBe("123456");
  });

  it.each(["", "12345", "1234567", "12a456", "abcdef"])(
    "refuses %j with codeInvalid",
    (code) => {
      const result = codeSchema.safeParse({ code });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toBe("codeInvalid");
    },
  );
});

describe("verifyErrorKey", () => {
  it("wrong or expired code -> codeWrong", () => {
    expect(verifyErrorKey("otp_expired")).toBe("codeWrong");
    expect(verifyErrorKey("invalid_credentials")).toBe("codeWrong");
  });

  it("too many tries -> tooManyTries", () => {
    expect(verifyErrorKey("over_request_rate_limit")).toBe("tooManyTries");
  });

  it("anything else -> generic", () => {
    expect(verifyErrorKey("unexpected_failure")).toBe("generic");
    expect(verifyErrorKey(undefined)).toBe("generic");
  });
});

describe("resendErrorKey", () => {
  it("rate limits -> tooManyCodes", () => {
    expect(resendErrorKey("over_email_send_rate_limit")).toBe("tooManyCodes");
    expect(resendErrorKey("over_request_rate_limit")).toBe("tooManyCodes");
  });

  it("anything else -> generic", () => {
    expect(resendErrorKey("unexpected_failure")).toBe("generic");
    expect(resendErrorKey(undefined)).toBe("generic");
  });
});

describe("pending email cookie value", () => {
  it("round-trips the email and when the code was sent", () => {
    const value = writePendingEmail({ email: "a@b.co", sentAt: 1700000000000 });
    expect(readPendingEmail(value)).toEqual({
      email: "a@b.co",
      sentAt: 1700000000000,
    });
  });

  it.each([
    undefined,
    "",
    "not json",
    "{}",
    '{"email":"a@b.co"}',
    '{"email":"not an email","sentAt":1}',
    '{"email":"a@b.co","sentAt":"soon"}',
  ])("ignores a broken or edited value %j", (value) => {
    expect(readPendingEmail(value)).toBeNull();
  });
});

describe("secondsUntilResend", () => {
  const sentAt = 1_700_000_000_000;

  it("waits the full 60 seconds right after a code was sent", () => {
    expect(RESEND_WAIT_SECONDS).toBe(60);
    expect(secondsUntilResend(sentAt, sentAt)).toBe(60);
  });

  it("counts down, rounding up so it never shows 0 too early", () => {
    expect(secondsUntilResend(sentAt, sentAt + 59_001)).toBe(1);
    expect(secondsUntilResend(sentAt, sentAt + 30_000)).toBe(30);
  });

  it("is 0 once 60 seconds have passed", () => {
    expect(secondsUntilResend(sentAt, sentAt + 60_000)).toBe(0);
    expect(secondsUntilResend(sentAt, sentAt + 999_999)).toBe(0);
  });

  it("never waits more than 60 seconds, even with a sentAt in the future", () => {
    expect(secondsUntilResend(sentAt + 3_600_000, sentAt)).toBe(60);
  });
});

describe("pending email: must choose a password (T-ACC-13)", () => {
  it("round-trips choosePassword", () => {
    const value = writePendingEmail({
      email: "a@b.co",
      sentAt: 1,
      choosePassword: true,
    });
    expect(readPendingEmail(value)?.choosePassword).toBe(true);
  });

  it("an old cookie without it still reads", () => {
    expect(readPendingEmail('{"email":"a@b.co","sentAt":1}')).toEqual({
      email: "a@b.co",
      sentAt: 1,
    });
  });
});
