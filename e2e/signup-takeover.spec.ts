import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { passwordCheck, signUp } from "../src/test/local-supabase";
import { codeFromEmail, countEmails } from "./mailpit";

// T-ACC-13: someone signs up first with another person's email and picks
// the password. When the real owner signs up, that password is wiped at
// once, and after the code the owner chooses their own. Needs local
// Supabase (`pnpm db:start`).

const origin = "http://localhost:3000";
const attackerPassword = "attacker-pass-1";
const ownerPassword = "owner-pass-1";

async function useEnglish(context: BrowserContext) {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
}

async function signUpInBrowser(page: Page, email: string, password: string) {
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Real Owner");
  await page.getByLabel("Shop name").fill("Real Shop");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create my shop" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
}

async function typeCode(page: Page, code: string) {
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();
}

// Local Supabase sends at most one email per second to the same address.
const emailGap = (page: Page) => page.waitForTimeout(1100);

test("an account started by someone else: their password dies, the owner chooses one", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `taken-${crypto.randomUUID().slice(0, 8)}@example.com`;

  // The attacker signs up first and never confirms.
  await signUp(
    email,
    { full_name: "Attacker", shop_name: "Attacker Shop" },
    attackerPassword,
    { confirm: false },
  );
  expect(await passwordCheck(email, attackerPassword)).toBe(
    "email_not_confirmed",
  );

  // The real owner signs up: the attacker's password stops working at once.
  await emailGap(page);
  const before = await countEmails(email);
  await signUpInBrowser(page, email, ownerPassword);
  expect(await passwordCheck(email, attackerPassword)).toBe(
    "invalid_credentials",
  );

  // Code -> choose a password (with a note why) -> the shop.
  await typeCode(page, await codeFromEmail(email, before));
  await expect(page).toHaveURL(/\/reset-password\?reason=newAccount$/);
  await expect(
    page.getByText("Someone started an account with this email before you."),
  ).toBeVisible();
  await page.getByLabel("New password").fill(ownerPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page).toHaveURL(/\/app$/);

  expect(await passwordCheck(email, ownerPassword)).toBe("ok");
  expect(await passwordCheck(email, attackerPassword)).toBe(
    "invalid_credentials",
  );
});

test("the same person signing up twice with the same password: no extra step", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `twice-${crypto.randomUUID().slice(0, 8)}@example.com`;

  await signUpInBrowser(page, email, ownerPassword);
  await emailGap(page);
  const before = await countEmails(email);
  await signUpInBrowser(page, email, ownerPassword);
  expect(await passwordCheck(email, ownerPassword)).toBe("email_not_confirmed");

  await typeCode(page, await codeFromEmail(email, before));
  await expect(page).toHaveURL(/\/app$/);
});
