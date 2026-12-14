import { describe, expect, it } from "vitest";

import { displayPhone, hasWhatsApp, normalizePhone } from "./normalize-phone";

const mobile = "+201001234567";

describe("normalizePhone (T-CON-1)", () => {
  it.each([
    ["01001234567", "as people type it"],
    ["+20 100 123 4567", "with spaces"],
    ["0020-100-123-4567", "00 instead of +"],
    ["201001234567", "20 without the +"],
    ["1001234567", "Excel dropped the first 0"],
    ["+20 (0)100 123 4567", "the 0 kept after +20"],
    ["(010) 0123.4567", "brackets and dots"],
    ["٠١٠٠١٢٣٤٥٦٧", "Arabic digits"],
    ["۰۱۰۰۱۲۳۴۵۶۷", "Persian digits"],
    ["‪+20 100 123‑4567‬", "copied from WhatsApp"],
  ])("%s -> +20 format (%s)", (typed) => {
    expect(normalizePhone(typed)).toBe(mobile);
  });

  it.each([
    ["02 2735 1234", "+20227351234"], // Cairo
    ["03 4871234", "+2034871234"], // Alexandria
    ["040 331 2345", "+20403312345"], // Tanta
    ["013 3212345", "+20133212345"], // Banha
  ])("a landline: %s", (typed, saved) => {
    expect(normalizePhone(typed)).toBe(saved);
  });

  it("a landline written with 20 and no +", () => {
    expect(normalizePhone("20227351234")).toBe("+20227351234");
    expect(normalizePhone("2034871234")).toBe("+2034871234");
  });

  it("a number from another country keeps its own code", () => {
    expect(normalizePhone("+966 50 123 4567")).toBe("+966501234567");
    expect(normalizePhone("00971501234567")).toBe("+971501234567");
  });

  it("normalising twice changes nothing", () => {
    expect(normalizePhone(mobile)).toBe(mobile);
  });

  it.each([
    ["", "empty"],
    ["   ", "only spaces"],
    ["0100123456", "one digit short"],
    ["010012345678", "one digit too many"],
    ["01301234567", "no such mobile network"],
    ["+20 100 123", "cut off"],
    ["01001234567 / 01112345678", "two numbers"],
    ["0100123456a", "a letter"],
    ["100+1234567", "+ in the middle"],
    ["+0123456789", "no country code starts with 0"],
    ["001001234567", "an Egyptian number with one 0 too many"],
    ["+1001234567", "+ instead of the first 0"],
    ["+21001234567", "+2 and a lost 0: no country has +210"],
    ["19123", "a hotline (not supported, PRD 03)"],
    ["+1234567890123456", "too long for any country"],
  ])("%j is refused: %s", (typed) => {
    expect(normalizePhone(typed)).toBeNull();
  });
});

describe("displayPhone (T-CON-2): the way people here write it", () => {
  it.each([
    ["+201001234567", "01001234567"],
    ["+20227351234", "0227351234"],
    ["+966501234567", "+966501234567"],
  ])("%s -> %s, and back when saved", (saved, shown) => {
    expect(displayPhone(saved)).toBe(shown);
    expect(normalizePhone(shown)).toBe(saved);
  });
});

it("hasWhatsApp: mobiles and other countries, not our landlines", () => {
  expect(hasWhatsApp("+201001234567")).toBe(true);
  expect(hasWhatsApp("+966501234567")).toBe(true);
  expect(hasWhatsApp("+20227351234")).toBe(false);
  expect(hasWhatsApp("+20133212345")).toBe(false); // Banha (013)
});
