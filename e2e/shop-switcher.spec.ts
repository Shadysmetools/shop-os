import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-ACC-15 (#116): someone in two shops picks one after logging in (it is
// remembered), switches in the header, and only ever sees the open shop's
// data. Someone in one shop sees no switcher. Needs local Supabase.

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

const hex64 = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

test("two shops: choose, switch, and see only the open shop's data", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const nameA = `Alpha Shop ${id}`;
  const nameB = `Beta Shop ${id}`;
  const owner = await signUp(
    `switch-owner-${id}@example.com`,
    { shop_name: nameA, full_name: "Ahmed Two Shops" },
    password,
  );
  const userId = owner.user!.id;
  const shopA = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(nameA)}`,
    ),
  )[0].id as string;
  const shopB = rowsOf(await asAdmin("POST", "shops", { name: nameB }))[0]
    .id as string;
  await asAdmin("POST", "shop_members", {
    shop_id: shopB,
    user_id: userId,
    role: "owner",
  });
  const [alpha] = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopA,
      name_en: "Alpha cable",
    }),
  );
  await asAdmin("POST", "products", { shop_id: shopB, name_en: "Beta cream" });
  for (const [shop, email] of [
    [shopA, `invite-a-${id}@example.com`],
    [shopB, `invite-b-${id}@example.com`],
  ])
    await asAdmin("POST", "invites", {
      shop_id: shop,
      email,
      role: "cashier",
      token_hash: hex64(),
      invited_by: userId,
    });

  // After logging in: choose a shop. No menu until then.
  await logIn(page, owner.user!.email!);
  await expect(
    page.getByRole("heading", { name: "Choose a shop" }),
  ).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main menu" })).toHaveCount(
    0,
  );
  // The header says I'm in 2 shops, not "No shop yet".
  const header = page.getByRole("banner");
  await expect(header.getByText("You're in 2 shops")).toBeVisible();
  await expect(header.getByText("No shop yet")).toHaveCount(0);
  const setLocale = (value: string) =>
    page
      .context()
      .addCookies([
        { name: "NEXT_LOCALE", value, url: "http://localhost:3000" },
      ]);
  await setLocale("ar");
  await page.reload();
  await expect(header.getByText("إنت في محلين")).toBeVisible();
  await expect(header.getByText("لسه مفيش محل")).toHaveCount(0);
  await setLocale("en");
  await page.goto("/app/products");
  await expect(
    page.getByRole("heading", { name: "Choose a shop" }),
  ).toBeVisible();
  await page.getByRole("button", { name: new RegExp(nameA) }).click();

  // Alpha is open: only Alpha's data.
  const switcher = page.getByLabel("Shop", { exact: true });
  await expect(switcher).toHaveValue(shopA);
  await page.goto("/app/products");
  await expect(
    page.getByText("Alpha cable").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Beta cream")).toHaveCount(0);

  // Switch to Beta in the header: only Beta's data, everywhere.
  await switcher.selectOption(shopB);
  // Wait for the switch itself (the POST), not just the picker's value.
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST"),
    page.getByRole("button", { name: "Open" }).click(),
  ]);
  await expect(page).toHaveURL(/\/app$/);
  await expect(switcher).toHaveValue(shopB);
  await page.goto("/app/products");
  await expect(
    page.getByText("Beta cream").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Alpha cable")).toHaveCount(0);
  // Alpha's product page from inside Beta: not found.
  const res = await page.goto(`/app/products/${alpha.id}`);
  expect(res?.status()).toBe(404);
  // Staff: Beta's invites only.
  await page.goto("/app/staff");
  await expect(page.getByText(`invite-b-${id}@example.com`)).toBeVisible();
  await expect(page.getByText(`invite-a-${id}@example.com`)).toHaveCount(0);

  // Remembered: a new tab opens Beta straight away.
  const again = await page.context().newPage();
  await again.goto("/app");
  await expect(again.getByLabel("Shop", { exact: true })).toHaveValue(shopB);

  // A stale tab: Beta's settings are open here; Alpha is opened in the other
  // tab; saving here is refused and Alpha keeps its name.
  await page.goto("/app/settings");
  await expect(page.getByLabel("Shop name")).toHaveValue(nameB);
  await again.getByLabel("Shop", { exact: true }).selectOption(shopA);
  await Promise.all([
    again.waitForResponse((r) => r.request().method() === "POST"),
    again.getByRole("button", { name: "Open" }).click(),
  ]);
  await expect(again.getByLabel("Shop", { exact: true })).toHaveValue(shopA);
  await page.getByLabel("Shop name").fill("Renamed in a stale tab");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/This page is for another shop/)).toBeVisible();
  // Refused, but what was typed is still there.
  await expect(page.getByLabel("Shop name")).toHaveValue(
    "Renamed in a stale tab",
  );
  const names = rowsOf(
    await asAdmin("GET", `shops?select=name&id=in.(${shopA},${shopB})`),
  ).map((r) => r.name);
  expect(names.sort()).toEqual([nameA, nameB].sort());

  // The same on the invite form (Alpha's staff page, Beta opened meanwhile).
  await page.goto("/app/staff");
  await again.getByLabel("Shop", { exact: true }).selectOption(shopB);
  await Promise.all([
    again.waitForResponse((r) => r.request().method() === "POST"),
    again.getByRole("button", { name: "Open" }).click(),
  ]);
  await expect(again.getByLabel("Shop", { exact: true })).toHaveValue(shopB);
  const invitee = `stale-${id}@example.com`;
  await page.getByLabel("Email").fill(invitee);
  await page.getByLabel("Role").first().selectOption("manager");
  await page.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText(/This page is for another shop/)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(invitee);
  await expect(page.getByLabel("Role").first()).toHaveValue("manager");

  // Removed from Beta: the choice no longer counts, and with one shop left
  // there is nothing to choose: Alpha opens, with no switcher. (Beta gets a
  // second owner first: the last owner can't be removed, T-ACC-14.)
  const coOwner = await signUp(
    `switch-co-owner-${id}@example.com`,
    {},
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopB,
    user_id: coOwner.user!.id,
    role: "owner",
  });
  const removed = await asAdmin(
    "DELETE",
    `shop_members?shop_id=eq.${shopB}&user_id=eq.${userId}`,
  );
  expect(removed.status, JSON.stringify(removed.body)).toBeLessThan(300);
  await page.goto("/app/products");
  await expect(
    page.getByText("Alpha cable").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByLabel("Shop", { exact: true })).toHaveCount(0);
});

test("one shop: no switcher, no choosing", async ({ page }) => {
  const id = crypto.randomUUID().slice(0, 8);
  const owner = await signUp(
    `switch-single-${id}@example.com`,
    { shop_name: `Only Shop ${id}` },
    password,
  );
  await logIn(page, owner.user!.email!);
  await expect(page.getByRole("banner")).toContainText(`Only Shop ${id}`);
  await expect(page.getByLabel("Shop", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Choose a shop" }),
  ).toHaveCount(0);
});

test("removed from the open shop while using the app: Home asks which shop, never 'No shop yet'", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const worker = await signUp(`removed-${id}@example.com`, {}, password);
  const shops: string[] = [];
  for (const name of ["One", "Two", "Three"]) {
    const [shop] = rowsOf(
      await asAdmin("POST", "shops", { name: `${name} ${id}` }),
    );
    shops.push(shop.id as string);
    await asAdmin("POST", "shop_members", {
      shop_id: shop.id,
      user_id: worker.user!.id,
      role: "manager",
    });
  }
  await logIn(page, worker.user!.email!);
  await page.getByRole("button", { name: new RegExp(`Two ${id}`) }).click();
  const menu = page.getByRole("navigation", { name: "Main menu" });
  await menu.getByRole("link", { name: "Products" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);

  const removed = await asAdmin(
    "DELETE",
    `shop_members?shop_id=eq.${shops[1]}&user_id=eq.${worker.user!.id}`,
  );
  expect(removed.status, JSON.stringify(removed.body)).toBeLessThan(300);

  // Links, not page loads: Next keeps the header and fetches only the page.
  // Another page first: not "Not allowed", my role isn't the problem.
  await menu.getByRole("link", { name: "Low stock" }).click();
  await expect(page).toHaveURL(/\/app\/low-stock$/);
  await expect(
    page.getByRole("heading", { name: "Choose a shop" }),
  ).toBeVisible();
  await menu.getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole("heading", { name: "Choose a shop" }),
  ).toBeVisible();
  await expect(page.getByText("No shop yet")).toHaveCount(0);
  await page.getByRole("button", { name: new RegExp(`Three ${id}`) }).click();
  await expect(page.getByLabel("Shop", { exact: true })).toHaveValue(shops[2]);
});
