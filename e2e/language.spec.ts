import { expect, test } from "@playwright/test";

// T-ACC-1: Arabic is right to left, and the switch changes text and direction
// without leaving the page.
test("switches between Arabic (RTL) and English (LTR) on the same page", async ({
  page,
}) => {
  const html = page.locator("html");
  await page.goto("/");
  const url = page.url();

  // A new visitor gets Arabic, right to left.
  await expect(html).toHaveAttribute("lang", "ar");
  await expect(html).toHaveAttribute("dir", "rtl");
  await expect(page.getByText("نظام محلك في مكان واحد")).toBeVisible();

  await page.getByRole("button", { name: "English" }).click();

  await expect(html).toHaveAttribute("lang", "en");
  await expect(html).toHaveAttribute("dir", "ltr");
  await expect(
    page.getByText("Your shop's system, in one place."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Get started" })).toBeVisible();
  expect(page.url()).toBe(url);

  // The choice is remembered: a reload stays in English.
  await page.reload();
  await expect(html).toHaveAttribute("lang", "en");

  await page.getByRole("button", { name: "العربية" }).click();

  await expect(html).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("button", { name: "ابدأ الآن" })).toBeVisible();
  expect(page.url()).toBe(url);
});
