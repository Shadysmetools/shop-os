import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { signUp } from "../src/test/local-supabase";
import { codeFromEmail } from "./mailpit";

// T-ACC-17 (#122): on a slow phone, the first second or two after a page
// appears, React isn't running yet. A tap on "Log in" then must still work.
// The forms post to Server Actions, which Next renders as real HTML forms,
// so the browser can send them by itself. Proved two ways:
// - JavaScript turned off: exactly the page before React runs.
// - The page's scripts held back, the button tapped at once, then the
//   scripts arrive: the real slow-phone case.
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const id = () => crypto.randomUUID().slice(0, 8);

async function useEnglish(context: BrowserContext) {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
}

async function logIn(page: Page, email: string, typed = password) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(typed);
  await page.getByRole("button", { name: "Log in" }).click();
}

test.describe("with JavaScript off (the page before it is ready)", () => {
  test.use({ javaScriptEnabled: false });

  test("log in works; a wrong password says so", async ({ page, context }) => {
    await useEnglish(context);
    const email = `before-ready-login-${id()}@example.com`;
    await signUp(email, { shop_name: `Ready ${id()}` }, password);

    await page.goto("/login");
    await logIn(page, email, "not-my-password");
    await expect(page.getByText("Email or password is wrong")).toBeVisible();

    await page.goto("/login");
    await logIn(page, email);
    await expect(page).toHaveURL(/\/app$/);
  });

  test("sign up, then the 6-digit code, opens my shop", async ({
    page,
    context,
  }) => {
    await useEnglish(context);
    const email = `before-ready-signup-${id()}@example.com`;
    const shopName = `Ready Shop ${id()}`;

    await page.goto("/signup");
    await page.getByLabel("Full name").fill("Slow Phone");
    await page.getByLabel("Shop name").fill(shopName);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create my shop" }).click();
    await expect(page).toHaveURL(/\/verify-email$/);

    await page.getByLabel("6-digit code").fill(await codeFromEmail(email));
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText(shopName)).toBeVisible();
  });

  test("forgot password sends the link", async ({ page, context }) => {
    await useEnglish(context);
    const email = `before-ready-reset-${id()}@example.com`;
    await signUp(email, {}, password);

    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText(/Check your email/)).toBeVisible();
  });
});

test("slow phone: Log in tapped before the scripts arrive still logs me in, once", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `before-ready-slow-${id()}@example.com`;
  await signUp(email, { shop_name: `Slow ${id()}` }, password);

  // Hold back every script of the app (any query string after .js) until
  // the tap is done, and count them: 0 held would mean React ran first and
  // this test proved nothing.
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await page.route(
    (url) =>
      url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js"),
    async (route) => {
      held++;
      await released;
      await route.continue();
    },
  );
  const logInPosts: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/login"
    )
      logInPosts.push(request.url());
  });

  await page.goto("/login", { waitUntil: "commit" });
  try {
    // Not ready yet: the Show password button needs JavaScript, so it is
    // still disabled (T-ACC-17, useHydrated).
    await expect(page.getByRole("button", { name: "Show" })).toBeDisabled();
    expect(held).toBeGreaterThan(0);
    await logIn(page, email);
  } finally {
    release(); // even if a step above fails, so nothing hangs
  }

  await expect(page).toHaveURL(/\/app$/);
  expect(logInPosts).toHaveLength(1);
});
