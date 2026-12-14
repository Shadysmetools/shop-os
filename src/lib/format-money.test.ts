import { describe, expect, it } from "vitest";

import { currencies, formatMoney } from "./format-money";

// Money is stored as integer minor units (piastres for EGP), CLAUDE.md
// rule 4. formatMoney only DISPLAYS it; math stays in pricing.ts.
//   / ‏ etc. are the invisible spaces and marks Intl uses.
const clean = (s: string) => s.replace(/[ ‎‏؜]/g, " ");

describe("formatMoney", () => {
  it("shows SAR as ر.س in Arabic (PRD 01, ACC-6)", () => {
    const text = clean(formatMoney(1250, "SAR", "ar"));
    expect(text).toContain("ر.س");
    expect(text).toContain("12.50");
  });

  it("uses Western digits in Arabic too (12.50, not ١٢٫٥٠)", () => {
    expect(formatMoney(1250, "EGP", "ar")).not.toMatch(/[٠-٩]/);
  });

  it("formats in English", () => {
    expect(clean(formatMoney(1250, "SAR", "en"))).toBe("SAR 12.50");
    expect(clean(formatMoney(1425000, "EGP", "en"))).toBe("EGP 14,250.00");
  });

  it("knows how many decimals each currency has (KWD has 3)", () => {
    expect(clean(formatMoney(1250, "KWD", "en"))).toBe("KWD 1.250");
  });

  it("offers the planned list of currencies, EGP first", () => {
    expect(currencies[0]).toBe("EGP");
    expect(currencies).toContain("SAR");
  });
});

describe("formatMoney, with a sign (a line of a statement)", () => {
  it.each([
    [32000, "+EGP 320.00"],
    [-20000, "-EGP 200.00"],
  ])("%s is %s", (amount, text) => {
    expect(clean(formatMoney(amount, "EGP", "en", true))).toBe(text);
  });

  it("has the sign in Arabic too", () => {
    expect(formatMoney(100, "EGP", "ar", true)).toContain("+");
    expect(formatMoney(-100, "EGP", "ar", true)).toContain("-");
  });
});
