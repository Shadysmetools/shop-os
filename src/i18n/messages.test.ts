import { describe, expect, it } from "vitest";

import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import { missingKeys } from "./missing-keys";

// Every UI string needs both languages (CLAUDE.md rule 7). If a key exists in
// one file but not the other, this test fails and names the missing key.
describe("translation files", () => {
  it("ar.json has every key that en.json has", () => {
    const missing = missingKeys(en, ar);
    expect(
      missing,
      `Missing in messages/ar.json: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("en.json has every key that ar.json has", () => {
    const missing = missingKeys(ar, en);
    expect(
      missing,
      `Missing in messages/en.json: ${missing.join(", ")}`,
    ).toEqual([]);
  });
});

describe("missingKeys", () => {
  it("names nested keys with dots", () => {
    const from = { Home: { title: "x", cta: "y" }, Nav: { back: "z" } };
    const to = { Home: { title: "x" } };

    expect(missingKeys(from, to)).toEqual(["Home.cta", "Nav.back"]);
  });

  it("finds nothing when both have the same keys", () => {
    expect(missingKeys({ a: { b: "1" } }, { a: { b: "2" } })).toEqual([]);
  });
});
