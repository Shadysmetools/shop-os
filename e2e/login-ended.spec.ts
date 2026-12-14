import { expect, test, type Browser } from "@playwright/test";

import { signUp } from "../src/test/local-supabase";

// The login ended while a form was open (logged out in another tab, or the
// cookie is gone). Save must open the log-in page, not "The page didn't
// load". Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function openAs(
  browser: Browser,
  path: string,
  options: Parameters<Browser["newContext"]>[0] = {},
) {
  const id = crypto.randomUUID().slice(0, 8);
  const { user } = await signUp(
    `login-ended-${id}@example.com`,
    { shop_name: `Login Ended ${id}` },
    password,
  );
  const context = await browser.newContext(options);
  const english = () =>
    context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
  await english();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(user!.email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto(path, { waitUntil: "networkidle" });
  const endLogin = async () => {
    await context.clearCookies();
    await english();
  };
  return { page, endLogin };
}

const forms = [
  ["/app/contacts/new", { Name: "Late", Phone: "01001234567" }, "Save"],
  ["/app/products/categories", { "New category": "Late" }, "Add category"],
  ["/app/settings", {}, "Save"],
] as const;

for (const [path, fields, button] of forms)
  test(`${path}: ${button} opens the log-in page`, async ({ browser }) => {
    const { page, endLogin } = await openAs(browser, path);
    for (const [label, value] of Object.entries(fields))
      await page.getByLabel(label).fill(value);
    await endLogin();
    // React sends it (not the browser's own form, tested below).
    const saved = page.waitForRequest((r) => r.method() === "POST");
    await page
      .getByRole("main")
      .getByRole("button", { name: button })
      .first()
      .click();
    expect((await saved).headers()["next-action"]).toBeTruthy();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  });

test("also when Save is tapped before the page is ready", async ({
  browser,
}) => {
  const { page, endLogin } = await openAs(browser, "/app/contacts/new", {
    javaScriptEnabled: false,
  });
  await page.getByLabel("Name").fill("Late");
  await page.getByLabel("Phone").fill("01001234567");
  await endLogin();
  const methods: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/login")) methods.push(request.method());
  });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  // A plain visit: what I typed isn't sent on to the log-in page.
  expect(methods).toEqual(["GET"]);
});
