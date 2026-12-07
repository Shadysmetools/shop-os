import { describe, expect, it } from "vitest";

import { fieldErrors } from "./auth";
import { logoRules, settingsSchema } from "./settings";

const good = {
  name: "Ahmed Mobile",
  currency: "EGP",
  language: "ar",
  phone: "01000000001",
  address: "Cairo",
};

describe("settingsSchema (same limits as the database checks)", () => {
  it("accepts good settings, trims, and turns empty phone/address into null", () => {
    const result = settingsSchema.safeParse({
      ...good,
      name: "  Ahmed Mobile ",
      phone: "",
      address: " ",
    });
    expect(result.data).toEqual({
      ...good,
      phone: null,
      address: null,
    });
  });

  it("names each problem", () => {
    const result = settingsSchema.safeParse({
      name: "",
      currency: "XYZ",
      language: "fr",
      phone: "0".repeat(21),
      address: "a".repeat(201),
    });
    expect(fieldErrors(result)).toEqual({
      name: "nameRequired",
      currency: "currencyInvalid",
      language: "languageInvalid",
      phone: "phoneTooLong",
      address: "addressTooLong",
    });
  });
});

describe("logoRules (PRD 01: under 2 MB, PNG/JPG/WebP)", () => {
  it("allows a small PNG, JPG or WebP", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp"]) {
      expect(logoRules.check({ type, size: 500_000 })).toBeNull();
    }
  });

  it("refuses a PDF and a 6 MB image with a clear key", () => {
    expect(logoRules.check({ type: "application/pdf", size: 1000 })).toBe(
      "logoType",
    );
    expect(logoRules.check({ type: "image/png", size: 6 * 1024 * 1024 })).toBe(
      "logoTooBig",
    );
  });
});
