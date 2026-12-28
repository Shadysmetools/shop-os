import { describe, expect, it } from "vitest";

import { cairoToday, shopToday } from "./report-dates";

// T-REP-1: a report's day is a day in the shop's time zone (PRD 06).
describe("shopToday", () => {
  it("00:30 in Cairo is already the next day, while UTC is still on the last", () => {
    // 10 Nov 22:30 UTC = 11 Nov 00:30 in Cairo (UTC+2).
    expect(shopToday("Africa/Cairo", new Date("2026-11-10T22:30:00Z"))).toBe(
      "2026-11-11",
    );
  });

  it("23:30 in Cairo is still that day", () => {
    expect(shopToday("Africa/Cairo", new Date("2026-11-10T21:30:00Z"))).toBe(
      "2026-11-10",
    );
  });

  it("another time zone", () => {
    expect(shopToday("Asia/Riyadh", new Date("2026-11-10T21:30:00Z"))).toBe(
      "2026-11-11",
    );
  });

  it("cairoToday is shopToday in Cairo", () => {
    const now = new Date("2026-03-01T23:00:00Z");
    expect(cairoToday(now)).toBe(shopToday("Africa/Cairo", now));
  });
});
