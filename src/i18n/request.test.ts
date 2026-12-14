import { beforeEach, describe, expect, it, vi } from "vitest";

// Every page needs its language, the error page too: a failure to read my
// shop's language must never break the page.
const saved = vi.hoisted(() => ({ value: undefined as string | undefined }));
const getMyMembership = vi.hoisted(() => vi.fn());
vi.mock("next-intl/server", () => ({
  getRequestConfig: (config: unknown) => config,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (saved.value ? { value: saved.value } : undefined),
  }),
}));
vi.mock("@/lib/auth", () => ({ getMyMembership }));

const config = (await import("./request")).default as unknown as () => Promise<{
  locale: string;
}>;

beforeEach(() => {
  vi.clearAllMocks();
  saved.value = undefined;
});

describe("the page's language", () => {
  it("my shop's language, when I never chose one", async () => {
    getMyMembership.mockResolvedValue({ shop: { language: "en" } });
    expect((await config()).locale).toBe("en");
  });

  it("my shops can't be read: Arabic, not a broken page", async () => {
    getMyMembership.mockRejectedValue(new Error("outage"));
    expect((await config()).locale).toBe("ar");
  });

  it("my own choice wins, without asking for my shop", async () => {
    saved.value = "en";
    expect((await config()).locale).toBe("en");
    expect(getMyMembership).not.toHaveBeenCalled();
  });
});
