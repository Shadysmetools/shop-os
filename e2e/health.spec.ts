import { expect, test } from "@playwright/test";

// Smoke test: the deploy answers /api/health. After a deploy the
// "Smoke test staging" workflow also passes the environment and commit it
// expects, so a stale or wrongly configured deploy fails here.
test("health check answers ok", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.ok()).toBe(true);
  const body = await response.json();
  expect(body.status).toBe("ok");

  const { E2E_EXPECT_ENV, E2E_EXPECT_COMMIT } = process.env;
  if (E2E_EXPECT_ENV) expect(body.env).toBe(E2E_EXPECT_ENV);
  if (E2E_EXPECT_COMMIT) expect(body.commit).toBe(E2E_EXPECT_COMMIT);
});
