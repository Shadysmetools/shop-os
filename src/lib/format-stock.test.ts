import { describe, expect, it } from "vitest";

import { formatDateTime, formatQty } from "./format-stock";

describe("formatQty", () => {
  it.each([
    [20, false, "20"],
    [2.5, false, "2.5"],
    [2.125, false, "2.125"],
    [1500, false, "1,500"],
    [20, true, "+20"],
    [-3, true, "-3"],
    [-0.25, true, "-0.25"],
  ])("%d (signed: %s) → %s in English", (qty, signed, text) => {
    expect(formatQty(qty, "en", signed).replace("−", "-")).toBe(text);
  });

  it("Arabic keeps Western digits, like money (decided on #14)", () => {
    expect(formatQty(2.5, "ar", false)).toMatch(/^2[.٫]5$/);
    expect(formatQty(20, "ar", true)).toMatch(/20/);
  });
});

describe("formatDateTime", () => {
  it("shows Cairo time, not the server's", () => {
    // 12:05 UTC on 8 Dec = 14:05 in Cairo (UTC+2 in winter).
    const text = formatDateTime("2026-12-08T12:05:00Z", "en");
    expect(text).toContain("2:05");
    expect(text).toContain("Dec");
  });

  it("Arabic keeps Western digits", () => {
    expect(formatDateTime("2026-12-08T12:05:00Z", "ar")).toMatch(/2:05|14:05/);
  });
});
