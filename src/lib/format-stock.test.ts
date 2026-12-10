import { describe, expect, it } from "vitest";

import { formatDate, formatDateTime, formatQty } from "./format-stock";

// Intl may put an invisible left-to-right mark (U+200E) before a sign, and
// may write the minus as U+2212. Remove/normalise them to compare.
// (Built from char codes so no invisible character sits in this file.)
const lrm = String.fromCharCode(0x200e);
const minus = String.fromCharCode(0x2212);
const plain = (text: string) => text.split(lrm).join("").split(minus).join("-");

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
    expect(plain(formatQty(qty, "en", signed))).toBe(text);
  });

  it("Arabic keeps Western digits and the sign, like money (decided on #14)", () => {
    expect(formatQty(2.5, "ar", false)).toMatch(/^2[.٫]5$/);
    expect(plain(formatQty(20, "ar", true))).toBe("+20");
    expect(plain(formatQty(-3, "ar", true))).toBe("-3");
  });
});

describe("formatDateTime", () => {
  // 12:05 UTC on 8 Dec = 14:05 in Cairo (UTC+2 in winter). "12:05" (UTC)
  // also contains "2:05", so the whole time is matched.
  it("shows Cairo time, not the server's", () => {
    const text = formatDateTime("2026-12-08T12:05:00Z", "en");
    expect(text).toMatch(/(^|\D)2:05\sPM/);
    expect(text).not.toContain("12:05");
    expect(text).toContain("Dec");
  });

  it("Arabic keeps Western digits", () => {
    const text = formatDateTime("2026-12-08T12:05:00Z", "ar");
    expect(text).toMatch(/(^|\D)2:05/);
    expect(text).not.toContain("12:05");
  });
});

describe("formatDate", () => {
  // 23:30 UTC on 9 Dec is already 10 Dec in Cairo.
  it("the day in Cairo, no time", () => {
    const text = formatDate("2026-12-09T23:30:00Z", "en");
    expect(text).toMatch(/(^|\D)10(\D|$)/);
    expect(text).toContain("Dec");
    expect(text).not.toMatch(/\d:\d\d/);
  });

  it("Arabic keeps Western digits", () => {
    expect(formatDate("2026-12-09T23:30:00Z", "ar")).toMatch(/10/);
  });
});
