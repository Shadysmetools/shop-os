import { describe, expect, it } from "vitest";

import { logoLetter } from "./logo-placeholder";

describe("logoLetter", () => {
  it("takes the first letter, uppercased", () => {
    expect(logoLetter("  test shop")).toBe("T");
  });
  it("works for Arabic and skips a leading ال", () => {
    expect(logoLetter("بقالة النور")).toBe("ب");
    expect(logoLetter("المحل")).toBe("م");
  });
  it("falls back to م for an empty name", () => {
    expect(logoLetter("   ")).toBe("م");
  });
});
