import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

// Some tests set up users with the local Supabase keys from .env.local
// (CI writes that file right after `pnpm db:start`).
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const isCI = !!process.env.CI;
const port = 3000;

// Set E2E_BASE_URL to test a deployed site instead (the "Smoke test staging"
// workflow does this after each staging deploy). Then no local server starts.
const deployedUrl = process.env.E2E_BASE_URL;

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
    baseURL: deployedUrl ?? `http://localhost:${port}`,
    // Keep a step-by-step replay (screenshots, DOM, network) of every failed test.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Start the app before the tests. CI builds first and runs the production
  // server; on a laptop we use the dev server, or reuse one that's already running.
  webServer: deployedUrl
    ? undefined
    : {
        command: isCI ? "pnpm start" : "pnpm dev",
        // Shows the Google button, which google-sign-in.spec.ts tests. If you
        // already have `pnpm dev` running, put this in your .env.local.
        env: { GOOGLE_SIGN_IN_ENABLED: "true" },
        url: `http://localhost:${port}`,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
});
