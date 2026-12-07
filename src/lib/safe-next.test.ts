import { describe, expect, it } from "vitest";

import { safeNext } from "./safe-next";

const origin = "https://shop-os.example";

describe("safeNext: only follow links to our own site (no open redirect)", () => {
  it("keeps a path on our site", () => {
    expect(safeNext("/invite/abc", origin)).toBe("/invite/abc");
    expect(safeNext(`${origin}/invite/abc?x=1`, origin)).toBe(
      "/invite/abc?x=1",
    );
  });

  it("refuses other websites, sneaky or not", () => {
    for (const next of [
      "https://evil.example/login",
      "//evil.example/login",
      "/\\evil.example",
      "javascript:alert(1)",
      `${origin}.evil.example/x`,
    ]) {
      expect(safeNext(next, origin), next).toBe("/app");
    }
  });

  it("falls back to /app when there is no next", () => {
    expect(safeNext(null, origin)).toBe("/app");
    expect(safeNext("", origin)).toBe("/app");
  });
});
