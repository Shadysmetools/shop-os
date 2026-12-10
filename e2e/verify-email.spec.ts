import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { codeFromEmail, countEmails, linkFromEmail } from "./mailpit";

// T-ACC-12: sign up, then type the 6-digit code from the email (read from
// Mailpit) on /verify-email. Needs local Supabase (`pnpm db:start`), which
// has email confirmation on like staging and production.

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function useEnglish(context: BrowserContext) {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
}

async function signUp(page: Page, email: string, shopName: string) {
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Code Test");
  await page.getByLabel("Shop name").fill(shopName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create my shop" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
}

async function typeCode(page: Page, code: string) {
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();
}

const id = () => crypto.randomUUID().slice(0, 8);

// Local Supabase sends at most one email per second to the same address
// (max_frequency in supabase/config.toml; hosted: 60 s). The app's own
// 60-second countdown is skipped in these tests, Supabase's isn't.
async function supabaseResendGap(page: Page) {
  await page.waitForTimeout(1100);
}

test("sign up -> code screen; /app waits; a wrong code is refused; the right one opens the shop", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const run = id();
  const email = `code-${run}@example.com`;
  const shopName = `Code Shop ${run}`;

  await signUp(page, email, shopName);
  // The email is shown so the person can spot a typo, but it's not in the URL.
  await expect(page.getByText(email)).toBeVisible();
  expect(page.url()).not.toContain("code-");

  // No way round the code.
  await page.goto("/app");
  await expect(page).toHaveURL(/\/verify-email$/);

  const code = await codeFromEmail(email);
  const wrong = code === "000000" ? "111111" : "000000";
  await typeCode(page, wrong);
  await expect(page.getByText("This code is wrong or expired")).toBeVisible();

  await typeCode(page, code);
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("banner")).toContainText(shopName);

  // Confirmed: the code screen has nothing left to do.
  await page.goto("/verify-email");
  await expect(page).toHaveURL(/\/app$/);
});

test("resend: a 60-second countdown, then a new code replaces the old one", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const run = id();
  const email = `resend-${run}@example.com`;

  await signUp(page, email, `Resend Shop ${run}`);
  const oldCode = await codeFromEmail(email);

  // Right after sign-up the button waits, counting down.
  const waiting = page.getByRole("button", { name: /Resend code in \d+ s/ });
  await expect(waiting).toBeDisabled();
  // The countdown survives a reload (it's in the cookie, not the page).
  await page.reload();
  await expect(waiting).toBeDisabled();

  // Skip the minute: pretend the code was sent long ago.
  await context.addCookies([
    {
      name: "pending_email",
      value: encodeURIComponent(JSON.stringify({ email, sentAt: 0 })),
      url: origin,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.reload();
  await supabaseResendGap(page);
  const before = await countEmails(email);
  await page.getByRole("button", { name: "Resend code", exact: true }).click();
  await expect(
    page.getByText("We sent you a new code. The old one no longer works."),
  ).toBeVisible();
  // And the countdown starts again.
  await expect(waiting).toBeDisabled();

  const newCode = await codeFromEmail(email, before);
  if (newCode !== oldCode) {
    await typeCode(page, oldCode);
    await expect(page.getByText("This code is wrong or expired")).toBeVisible();
  }
  await typeCode(page, newCode);
  await expect(page).toHaveURL(/\/app$/);
});

test("logging in before confirming sends a new code and opens the code screen", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const run = id();
  const email = `late-${run}@example.com`;
  const shopName = `Late Shop ${run}`;

  await signUp(page, email, shopName);
  await context.clearCookies(); // a new visit, days later
  await useEnglish(context);

  await supabaseResendGap(page);
  const before = await countEmails(email);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);

  await typeCode(page, await codeFromEmail(email, before));
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("banner")).toContainText(shopName);
});

test("the code screen is in Arabic by default", async ({ page }) => {
  await page.goto("/signup");
  const run = id();
  const email = `ar-${run}@example.com`;
  await page.getByLabel("اسمك").fill("تجربة");
  await page.getByLabel("اسم المحل").fill(`محل ${run}`);
  await page.getByLabel("الإيميل").fill(email);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "اعمل محلي" }).click();

  await expect(page).toHaveURL(/\/verify-email$/);
  await expect(
    page.getByRole("heading", { name: "افتح إيميلك" }),
  ).toBeVisible();
  // Typed with Arabic digits: still accepted.
  const code = await codeFromEmail(email);
  const arabic = code.replace(/\d/g, (d) =>
    String.fromCharCode(0x0660 + Number(d)),
  );
  await page.getByLabel("الكود (6 أرقام)").fill(arabic);
  await page.getByRole("button", { name: "تأكيد" }).click();
  await expect(page).toHaveURL(/\/app$/);
});

test("the backup link in the email also confirms, and the code screen is done", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const run = id();
  const email = `link-${run}@example.com`;

  await signUp(page, email, `Link Shop ${run}`);
  await page.goto(await linkFromEmail(email));
  await expect(page).toHaveURL(/\/app$/);
  const cookies = await context.cookies();
  expect(cookies.map((c) => c.name)).not.toContain("pending_email");

  // Logged out later: /app asks for the login, not a code.
  await page.getByRole("button", { name: "Log out" }).click();
  // Let the log-out finish before opening /app again.
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
});
