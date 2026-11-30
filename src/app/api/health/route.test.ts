import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

describe("GET /api/health", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns ok with the environment and the short commit", async () => {
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc1234def5678");

    const response = GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      env: "staging",
      commit: "abc1234",
    });
  });

  it("uses Vercel's own environment name if APP_ENV was forgotten", async () => {
    vi.stubEnv("APP_ENV", undefined);
    vi.stubEnv("VERCEL_ENV", "preview");

    const body = await GET().json();

    expect(body.env).toBe("preview");
  });

  it("falls back to development and local on a laptop", async () => {
    vi.stubEnv("APP_ENV", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", undefined);

    const response = GET();

    expect(await response.json()).toEqual({
      status: "ok",
      env: "development",
      commit: "local",
    });
  });

  it("tells browsers and CDNs never to cache the answer", () => {
    const response = GET();

    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
