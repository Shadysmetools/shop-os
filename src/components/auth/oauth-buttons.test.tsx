import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The Google button only shows where Google is switched on (T-ACC-9).
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/lib/oauth-actions", () => ({ continueWithProviderAction: "/" }));

const { OAuthButtons } = await import("./oauth-buttons");
const html = async () =>
  renderToStaticMarkup(await OAuthButtons({ from: "login" }));

afterEach(() => vi.unstubAllEnvs());

describe("OAuthButtons", () => {
  it("GOOGLE_SIGN_IN_ENABLED=true: the button and the 'or with email' line", async () => {
    vi.stubEnv("GOOGLE_SIGN_IN_ENABLED", "true");
    expect(await html()).toContain("continueWith.google");
    expect(await html()).toContain("orEmail");
  });

  it.each([undefined, "", "false", "TRUE", "1"])(
    "GOOGLE_SIGN_IN_ENABLED=%j: nothing at all, not even the line",
    async (value) => {
      vi.stubEnv("GOOGLE_SIGN_IN_ENABLED", value);
      expect(await html()).toBe("");
    },
  );
});
