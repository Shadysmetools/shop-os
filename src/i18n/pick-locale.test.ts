import { describe, expect, it } from "vitest";

import { pickLocale } from "./config";

// T-ACC-7: your own choice wins; if you never chose, your shop's language;
// otherwise Arabic.
describe("pickLocale", () => {
  it("uses the visitor's own choice (cookie) first", () => {
    expect(pickLocale("en", "ar")).toBe("en");
    expect(pickLocale("ar", "en")).toBe("ar");
  });

  it("uses the shop's language when the visitor never chose", () => {
    expect(pickLocale(undefined, "en")).toBe("en");
  });

  it("falls back to Arabic, and ignores unknown values", () => {
    expect(pickLocale(undefined, undefined)).toBe("ar");
    expect(pickLocale("fr", "de")).toBe("ar");
  });
});
