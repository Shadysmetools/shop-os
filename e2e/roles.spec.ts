import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-ACC-5: a cashier doesn't see owner-only menu items, and typing the URL
// shows "Not allowed". Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";

async function logIn(page: Page, email: string) {
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test("owner sees Staff and Settings; a cashier sees neither and gets Not allowed", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Roles Shop ${id}`;

  // Owner signs up with a shop (the T-ACC-3 trigger makes them owner).
  const owner = await signUp(
    `roles-owner-${id}@example.com`,
    { shop_name: shopName },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;

  // A cashier joins the shop (test setup; invites come in T-ACC-6).
  const cashier = await signUp(`roles-cashier-${id}@example.com`, {}, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });

  const ownerPage = await (await browser.newContext()).newPage();
  await logIn(ownerPage, owner.user!.email);
  const ownerNav = ownerPage.getByRole("navigation");
  await expect(ownerNav.getByRole("link", { name: "Staff" })).toBeVisible();
  await expect(ownerNav.getByRole("link", { name: "Settings" })).toBeVisible();
  await ownerNav.getByRole("link", { name: "Settings" }).click();
  await expect(ownerPage.getByText("Not allowed")).toHaveCount(0);

  const cashierPage = await (await browser.newContext()).newPage();
  await logIn(cashierPage, cashier.user!.email);
  await expect(cashierPage.getByRole("banner")).toContainText(shopName);
  const cashierNav = cashierPage.getByRole("navigation");
  await expect(cashierNav.getByRole("link", { name: "Staff" })).toHaveCount(0);
  await expect(cashierNav.getByRole("link", { name: "Settings" })).toHaveCount(
    0,
  );

  // Typing the address doesn't help: the server checks the role too.
  await cashierPage.goto("/app/settings");
  await expect(cashierPage.getByText("Not allowed")).toBeVisible();
  await cashierPage.goto("/app/staff");
  await expect(cashierPage.getByText("Not allowed")).toBeVisible();
});
