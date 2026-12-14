import { expect, test, type Page, type Request } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-ACC-15 (#116): the header must always name the shop the page shows and
// saves into. After a link click Next keeps the old header and fetches only
// the page, so when the open shop changed meanwhile they could disagree.
// Needs local Supabase.

const password = "a-good-password-1";

/** A manager in these shops, logged in, with the first one open. */
async function managerIn(page: Page, names: string[]) {
  const id = crypto.randomUUID().slice(0, 8);
  const user = await signUp(`header-${id}@example.com`, {}, password);
  const shops: { id: string; name: string }[] = [];
  for (const base of names) {
    const name = `${base} ${id}`;
    const [shop] = rowsOf(await asAdmin("POST", "shops", { name }));
    await asAdmin("POST", "shop_members", {
      shop_id: shop.id,
      user_id: user.user!.id,
      role: "manager",
    });
    await asAdmin("POST", "products", {
      shop_id: shop.id,
      name_en: `${base} product`,
    });
    shops.push({ id: shop.id as string, name });
  }
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.user!.email!);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByRole("button", { name: new RegExp(shops[0].name) }).click();
  await expect(page.getByLabel("Shop", { exact: true })).toHaveValue(
    shops[0].id,
  );
  return { shops, userId: user.user!.id };
}

/** Next fetching a page or a refresh, not a link it only prepares. */
const isPageFetch = (r: Request) =>
  r.url().includes("/app") &&
  r.headers()["rsc"] === "1" &&
  !r.headers()["next-router-prefetch"];

const menuLink = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Main menu" })
    .getByRole("link", { name });

test("two tabs: after a switch in the other tab, the next link updates the header too", async ({
  page,
}) => {
  const { shops } = await managerIn(page, ["Alpha", "Beta"]);
  const other = await page.context().newPage();
  await other.goto("/app");
  await other.getByLabel("Shop", { exact: true }).selectOption(shops[1].id);
  await Promise.all([
    other.waitForResponse((r) => r.request().method() === "POST"),
    other.getByRole("button", { name: "Open" }).click(),
  ]);
  await expect(other.getByLabel("Shop", { exact: true })).toHaveValue(
    shops[1].id,
  );

  // Hold back the refresh (the second fetch; the first is the page itself),
  // like a slow phone.
  let fetches = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/app**", async (route) => {
    if (isPageFetch(route.request()) && ++fetches > 1) await held;
    await route.continue();
  });
  await menuLink(page, "Products").click();
  await expect(
    page.getByText("Beta product").filter({ visible: true }).first(),
  ).toBeVisible();
  // The header still says Alpha: until it follows, nothing on the page can
  // be pressed or typed in.
  await expect(page.getByRole("main").locator("[inert]")).toHaveCount(1);
  release();
  await expect(page.getByLabel("Shop", { exact: true })).toHaveValue(
    shops[1].id,
  );
  await expect(page.getByRole("main").locator("[inert]")).toHaveCount(0);

  // It settles: once they agree, no more refreshing.
  let requests = 0;
  page.on("request", (r) => {
    if (isPageFetch(r)) requests++;
  });
  await page.waitForTimeout(1500);
  expect(requests).toBe(0);
});

test("removed from the open shop with one left: the header names the one left", async ({
  page,
}) => {
  const { shops, userId } = await managerIn(page, ["Alpha", "Beta"]);
  const removed = await asAdmin(
    "DELETE",
    `shop_members?shop_id=eq.${shops[0].id}&user_id=eq.${userId}`,
  );
  expect(removed.status, JSON.stringify(removed.body)).toBeLessThan(300);

  await menuLink(page, "Products").click();
  await expect(
    page.getByText("Beta product").filter({ visible: true }).first(),
  ).toBeVisible();
  const header = page.getByRole("banner");
  await expect(header).toContainText(shops[1].name);
  await expect(header).not.toContainText(shops[0].name);
  await expect(page.getByLabel("Shop", { exact: true })).toHaveCount(0);
});
