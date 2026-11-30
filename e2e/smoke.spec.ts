import { expect, test } from "@playwright/test";

// Smoke test: if this fails, the app doesn't even load. Run it after every deploy too.
test("home page loads with the Shop OS title and button", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Deliberately wrong title");
  await expect(page.getByRole("heading", { name: "Shop OS" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Get started" })).toBeVisible();
});
