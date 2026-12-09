import { describe, expect, it } from "vitest";

import { logoColour, logoLetter } from "./logo-placeholder";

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

describe("logoColour", () => {
  it("is stable for the same shop and always a hex colour", () => {
    expect(logoColour("abc")).toBe(logoColour("abc"));
    expect(logoColour("abc")).toMatch(/^#[0-9A-F]{6}$/);
  });
});
