import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { signUp } from "../src/test/local-supabase";

// T-ACC-9 (#76): "Continue with Google". Google itself can't take part in a
// test (it needs Shady's Google app, and a real Google account), so:
// - the button: we check it sends the browser to Supabase's Google sign-in
//   with our way back, then stop that request;
// - the way back (/auth/callback): cancel and a bad code;
// - /welcome: what a first Google sign-in sees, with an account that has
//   no shop yet (made here with email; the page doesn't care how).
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const id = () => crypto.randomUUID().slice(0, 8);

async function useEnglish(context: BrowserContext) {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
}

// Stops the request to Supabase's /authorize and returns its address.
async function catchAuthorize(page: Page) {
  let caught: URL | null = null;
  await page.route("**/auth/v1/authorize?**", async (route) => {
    caught = new URL(route.request().url());
    await route.fulfill({ status: 200, body: "stopped by the test" });
  });
  return () => caught;
}

for (const from of ["login", "signup"] as const) {
  test(`${from}: "Continue with Google" goes to Supabase's Google sign-in, coming back to /auth/callback`, async ({
    page,
    context,
  }) => {
    await useEnglish(context);
    const authorize = await catchAuthorize(page);
    await page.goto(`/${from}`);
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await expect.poll(() => authorize()).not.toBeNull();

    const url = authorize()!;
    expect(url.searchParams.get("provider")).toBe("google");
    expect(url.searchParams.get("redirect_to")).toBe(
      `${origin}/auth/callback?from=${from}`,
    );
    // PKCE: the code that comes back only works in this browser.
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
  });
}

test("the button is in Arabic by default, above the email form", async ({
  page,
}) => {
  await page.goto("/signup");
  const google = page.getByRole("button", { name: "كمّل بحساب Google" });
  await expect(google).toBeVisible();
  const email = page.getByLabel("الإيميل");
  const [googleBox, emailBox] = await Promise.all([
    google.boundingBox(),
    email.boundingBox(),
  ]);
  expect(googleBox!.y).toBeLessThan(emailBox!.y);
});

test("cancel on Google's screen: back on sign up with a clear message", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  await page.goto(
    "/auth/callback?from=signup&error=access_denied&error_description=The+user+denied",
  );
  await expect(page).toHaveURL(/\/signup\?oauth=oauthCancelled$/);
  // (Next adds its own hidden role="alert" page announcer: pick ours.)
  await expect(
    page.getByRole("alert").filter({
      hasText: "Google sign-in was cancelled. Try again, or use your email.",
    }),
  ).toBeVisible();
});

test("a bad or used code: back on log in with a message", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  await page.goto("/auth/callback?from=login&code=not-a-real-code");
  await expect(page).toHaveURL(/\/login\?oauth=oauthFailed$/);
  await expect(
    page.getByRole("alert").filter({
      hasText: "Signing in with Google didn't work. Please try again.",
    }),
  ).toBeVisible();
});

test("/welcome: a first sign-in without a shop names it once, then opens it", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `welcome-${id()}@example.com`;
  await signUp(email, {}, password); // no shop_name: like a Google account

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/welcome");
  await expect(
    page.getByRole("heading", { name: "Name your shop" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Create my shop" }).click();
  await expect(page.getByText("Enter your shop's name")).toBeVisible();

  const shopName = `Google Shop ${id()}`;
  await page.getByLabel("Shop name").fill(shopName);
  await page.getByRole("button", { name: "Create my shop" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText(shopName)).toBeVisible();

  // Only once: with a shop, /welcome just opens the app.
  await page.goto("/welcome");
  await expect(page).toHaveURL(/\/app$/);
});

test("/welcome: someone invited to another shop is told not to create one, and can log out", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  const email = `invited-${id()}@example.com`;
  await signUp(email, {}, password);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/welcome");
  await expect(
    page.getByText(
      "Invited to work in someone else's shop? Don't create one: open the invite link in your email.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("/welcome when logged out: log in first", async ({ page }) => {
  await page.goto("/welcome");
  await expect(page).toHaveURL(/\/login$/);
});
