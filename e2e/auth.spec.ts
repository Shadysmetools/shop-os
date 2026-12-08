import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { codeFromEmail } from "./mailpit";

// T-ACC-3: sign up (then the email code, T-ACC-12) creates my shop, /app
// shows it, and /app is closed to logged-out visitors. Needs local Supabase
// (`pnpm db:start`).

const run = () => crypto.randomUUID().slice(0, 8);

async function useEnglish(context: BrowserContext) {
  await context.addCookies([
    { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
  ]);
}

async function signUp(page: Page, email: string, shopName: string) {
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Ahmed Test");
  await page.getByLabel("Shop name").fill(shopName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a-good-password-1");
  await page.getByRole("button", { name: "Create my shop" }).click();
}

// T-ACC-12: sign up, then type the code from the email (Mailpit).
async function signUpAndConfirm(page: Page, email: string, shopName: string) {
  await signUp(page, email, shopName);
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.getByLabel("6-digit code").fill(await codeFromEmail(email));
  await page.getByRole("button", { name: "Confirm" }).click();
}

test("sign up creates my shop and shows its name in /app", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const id = run();
  const shopName = `Ahmed Mobile ${id}`;

  await signUpAndConfirm(page, `e2e-${id}@example.com`, shopName);

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("banner")).toContainText(shopName);
});

test("a logged-out visitor opening /app is sent to /login", async ({
  page,
}) => {
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
});

test("log out, press Back, no shop data; log in again, shop is back", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const id = run();
  const email = `e2e-${id}@example.com`;
  const shopName = `Back Button ${id}`;

  await signUpAndConfirm(page, email, shopName);
  await expect(page.getByRole("banner")).toContainText(shopName);

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goBack();
  await expect(page.getByText(shopName)).toHaveCount(0);

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a-good-password-1");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("banner")).toContainText(shopName);
});

test("signing up twice with the same email says to log in instead", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const id = run();
  const email = `e2e-${id}@example.com`;

  await signUpAndConfirm(page, email, `First ${id}`);
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await signUp(page, email, `Second ${id}`);
  await expect(
    page.getByText("This email already has an account. Log in instead."),
  ).toBeVisible();
});

test("errors are shown in Arabic by default", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("كلمة المرور").fill("short");
  await page.getByRole("button", { name: "اعمل محلي" }).click();

  await expect(
    page.getByText("كلمة المرور لازم تكون 8 حروف على الأقل"),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/signup$/);
});
