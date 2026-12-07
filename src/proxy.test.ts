import { describe, expect, it } from "vitest";

import { config } from "./proxy";

// The proxy refreshes the login cookie. Pages can't save a refreshed cookie,
// so every page that needs a login must be in the matcher, or an expired
// token gets refreshed and then lost (T-ACC-8 review).
describe("proxy matcher", () => {
  it("runs on every page that needs a login", () => {
    for (const path of ["/app", "/app/:path*", "/reset-password"]) {
      expect(config.matcher, path).toContain(path);
    }
  });
});
