import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { signUp } from "../src/test/local-supabase";
import { countEmails, linkFromEmail } from "./mailpit";

// T-ACC-8: forgot password. The reset email is read from Mailpit (local
// Supabase's mail catcher). Needs local Supabase (`pnpm db:start`).

const oldPassword = "a-good-password-1";
const newPassword = "a-brand-new-password-2";
const resetSent =
  "Check your email. If this address has an account, we've sent it a link to reset your password.";
const linkExpired =
  "This link has expired or was already used. Ask for a new one below.";

const run = () => crypto.randomUUID().slice(0, 8);

async function useEnglish(context: BrowserContext) {
  await context.addCookies([
    { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
  ]);
}

async function askForReset(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(resetSent)).toBeVisible();
}

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

test("forgot password: email link, new password, the old one stops working", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `reset-${run()}@example.com`;
  await signUp(email, { shop_name: "Reset Shop" }, oldPassword);

  await askForReset(page, email);

  await page.goto(await linkFromEmail(email));
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.getByLabel("New password").fill(newPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await logIn(page, email, oldPassword);
  await expect(page.getByText("Email or password is wrong")).toBeVisible();

  await logIn(page, email, newPassword);
  await expect(page).toHaveURL(/\/app$/);
});

test("an email with no account gets the same message and no email", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `nobody-${run()}@example.com`;

  await askForReset(page, email);

  // Give Supabase time to send, in case it (wrongly) did.
  await page.waitForTimeout(2000);
  expect(await countEmails(email)).toBe(0);
});

test("a used reset link says it expired and offers a new one", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `reuse-${run()}@example.com`;
  await signUp(email, { shop_name: "Reuse Shop" }, oldPassword);
  await askForReset(page, email);
  const link = await linkFromEmail(email);

  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password$/);

  // Second time: the one-time token is gone.
  await context.clearCookies();
  await useEnglish(context);
  await page.goto(link);
  await expect(page).toHaveURL(/\/forgot-password\?error=linkExpired$/);
  await expect(page.getByText(linkExpired)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send reset link" }),
  ).toBeVisible();
});

test("/reset-password without the email link goes to forgot password", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  await page.goto("/reset-password");
  await expect(page).toHaveURL(/\/forgot-password\?error=linkExpired$/);
  await expect(page.getByText(linkExpired)).toBeVisible();
});

test("a new password under 8 characters is refused", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `short-${run()}@example.com`;
  await signUp(email, { shop_name: "Short Shop" }, oldPassword);
  await askForReset(page, email);
  await page.goto(await linkFromEmail(email));
  await expect(page).toHaveURL(/\/reset-password$/);

  await page.getByLabel("New password").fill("short12");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(
    page.getByText("Password must be at least 8 characters"),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);
});
