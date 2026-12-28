import { describe, expect, it } from "vitest";

import { addDays, cairoToday, lastDays, shopToday } from "./report-dates";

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

describe("addDays and lastDays", () => {
  it("over a month and a year end", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });
  it("the 7 days up to today, oldest first", () => {
    expect(lastDays("2026-03-02", 7)).toEqual([
      "2026-02-24",
      "2026-02-25",
      "2026-02-26",
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
  });
  it("never moves on a summer-time change (days, not hours)", () => {
    // Egypt moves the clock on the last Friday of April.
    expect(addDays("2026-04-24", 1)).toBe("2026-04-25");
  });
});
