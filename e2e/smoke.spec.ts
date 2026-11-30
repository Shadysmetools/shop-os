import { expect, test } from "@playwright/test";

// Smoke test: if this fails, the app doesn't even load. Run it after every deploy too.
// A new visitor has no language cookie, so the page is in Arabic (the default).
test("home page loads with the Shop OS title and the sign-up link", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Shop OS");
  await expect(page.getByRole("heading", { name: "Shop OS" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ابدأ الآن" })).toBeVisible();
});
