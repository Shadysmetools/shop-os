import { describe, expect, it } from "vitest";

import { normalizeSearch, normalizeSearchExamples } from "./normalize-search";

// T-INV-9: Arabic is typed many ways. Search compares both sides after
// this, so "ايفون" finds "أيفون". The database function normalize_search
// must give the same answers (checked in arabic-search.db.test.ts).

describe("normalizeSearch", () => {
  it.each(normalizeSearchExamples)("%j → %j", (text, expected) => {
    expect(normalizeSearch(text)).toBe(expected);
  });

  it("the ticket's product is found however it's typed", () => {
    const product = normalizeSearch("شاحن أيفون");
    for (const typed of ["ايفون", "شاحن ايفون", "أيفون", "شاحن أيفون"])
      expect(product).toContain(normalizeSearch(typed));
  });
});
