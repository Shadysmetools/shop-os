import { describe, expect, it } from "vitest";

import { defaultLocale, directionOf, isLocale, locales } from "./config";

describe("locale config", () => {
  it("supports Arabic and English, with Arabic as the default", () => {
    expect(locales).toEqual(["ar", "en"]);
    expect(defaultLocale).toBe("ar");
  });

  it("reads Arabic right to left and English left to right", () => {
    expect(directionOf("ar")).toBe("rtl");
    expect(directionOf("en")).toBe("ltr");
  });

  it("only accepts the locales we support", () => {
    expect(isLocale("ar")).toBe(true);
    expect(isLocale("en")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});
