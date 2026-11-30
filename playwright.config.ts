import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

// Some tests set up users with the local Supabase keys from .env.local
// (CI writes that file right after `pnpm db:start`).
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const isCI = !!process.env.CI;
const port = 3000;

export default defineConfig({
  testDir: "./e2e",
  // A test.only left in by mistake would silently skip every other test in CI.
  forbidOnly: isCI,
  // No automatic retries: a flaky test must be fixed, not re-run until green.
  retries: 0,
  reporter: isCI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${port}`,
    // Keep a step-by-step replay (screenshots, DOM, network) of every failed test.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Start the app before the tests. CI builds first and runs the production
  // server; on a laptop we use the dev server, or reuse one that's already running.
  webServer: {
    command: isCI ? "pnpm start" : "pnpm dev",
    url: `http://localhost:${port}`,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
});
