import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-UX-3 (#112): one-thumb navigation and a readable stock history on a
// 390x844 phone, in Arabic and English. Desktop keeps the top menu.
// Needs local Supabase (`pnpm db:start`).

const phone = { width: 390, height: 844 };
const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function logIn(page: Page, email: string, locale: "ar" | "en") {
  const setLocale = (value: string) =>
    page.context().addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await setLocale(locale);
  await page.reload();
}

// Nothing on the page is wider than the screen (no sideways scrolling).
async function expectNoSidewaysScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(width);
}

// A shop with an owner (and optionally a cashier) and one product with
// some history, made through the API.
async function makeShop(id: string, shopName: string) {
  const owner = await signUp(
    `phone-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Saad" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
  const cashier = await signUp(
    `phone-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const [product] = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "Phone charger",
      name_ar: "شاحن موبايل",
    }),
  );
  const moves = await asAdmin(
    "POST",
    "stock_movements",
    [
      // A minute earlier: one request gives both lines the same time.
      {
        type: "opening",
        qty: 20,
        note: null,
        reason: null,
        created_at: new Date(Date.now() - 60_000).toISOString(),
      },
      {
        type: "adjustment",
        reason: "damaged",
        created_at: new Date().toISOString(),
        qty: -3,
        // Long, with no spaces in the middle: it must wrap, not overflow.
        note: "The whole box fell off the top shelf near the window: https://example.com/a-very-long-link-without-any-spaces",
      },
    ].map((m) => ({
      ...m,
      shop_id: shopId,
      product_id: product.id,
      created_by: owner.user!.id,
    })),
  );
  expect(moves.status, JSON.stringify(moves.body)).toBe(201);
  return {
    ownerEmail: owner.user!.email!,
    cashierEmail: cashier.user!.email!,
    productId: product.id as string,
  };
}

const newPhonePage = async (browser: Browser) =>
  (await browser.newContext({ viewport: phone })).newPage();

test("owner, Arabic, on a phone: tab bar, More, shop name, history cards", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  // A long name: on a phone it wraps, never cut off with "...".
  const shopName = `محل الأمل للموبايلات والإكسسوارات ${id}`;
  const { ownerEmail, productId } = await makeShop(id, shopName);
  const page = await newPhonePage(browser);
  await logIn(page, ownerEmail, "ar");

  // One menu on a phone: the bottom tab bar, four tabs in this order.
  const nav = page.getByRole("navigation", { name: "القائمة الرئيسية" });
  await expect(nav).toHaveCount(1);
  await expect(nav.getByRole("link")).toHaveText([
    "الرئيسية",
    "البضاعة",
    "المخزون",
    "المزيد",
  ]);
  const box = (await nav.boundingBox())!;
  expect(box.y + box.height).toBeCloseTo(phone.height, 0); // at the bottom
  await expect(nav.getByRole("link", { name: "الرئيسية" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // The shop name: whole, not cut off.
  const name = page.getByRole("banner").getByText(shopName);
  await expect(name).toBeVisible();
  expect(
    await name.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        getComputedStyle(el).textOverflow !== "ellipsis",
    ),
  ).toBe(true);
  // Language and Log out moved to More: the header is the shop.
  await expect(page.getByRole("banner").getByRole("button")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // More: Staff, Settings, the language switch, Log out.
  await nav.getByRole("link", { name: "المزيد" }).click();
  await expect(page).toHaveURL(/\/app\/more$/);
  await expect(nav.getByRole("link", { name: "المزيد" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "الشغالين معاك" })).toBeVisible();
  await expect(main.getByRole("link", { name: "الإعدادات" })).toBeVisible();
  await expect(main.getByRole("group", { name: "اللغة" })).toBeVisible();
  await main.getByRole("link", { name: "الإعدادات" }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  // Staff and Settings belong to More.
  await expect(nav.getByRole("link", { name: "المزيد" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Stock history: one stacked card per movement, nothing clipped.
  await page.goto(`/app/products/${productId}`);
  const history = page.getByRole("list", { name: "سجل الحركة" });
  const cards = history.getByRole("listitem");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("تالف");
  await expect(cards.first()).toContainText("-3");
  await expect(cards.first()).toContainText("Ahmed Saad");
  await expect(cards.first()).toContainText(ownerEmail);
  await expect(cards.first()).toContainText(/\d{1,2}:\d{2}/);
  await expect(cards.nth(1)).toContainText("+20");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // The tab bar never covers the end of the page.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const lastCard = (await cards.last().boundingBox())!;
  const bar = (await nav.boundingBox())!;
  expect(lastCard.y + lastCard.height).toBeLessThanOrEqual(bar.y);

  // Log out from More.
  await page.goto("/app/more");
  await page.getByRole("button", { name: "خروج" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("cashier, English, on a phone: Home · Products · More, first names only", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const { cashierEmail, ownerEmail, productId } = await makeShop(
    id,
    `Phone Shop ${id}`,
  );
  const page = await newPhonePage(browser);
  await logIn(page, cashierEmail, "en");

  const nav = page.getByRole("navigation", { name: "Main menu" });
  await expect(nav.getByRole("link")).toHaveText(["Home", "Products", "More"]);

  await nav.getByRole("link", { name: "More" }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Staff" })).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Log out" })).toBeVisible();

  await page.goto(`/app/products/${productId}`);
  const cards = page
    .getByRole("list", { name: "Stock history" })
    .getByRole("listitem");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("Damaged");
  await expect(cards.first()).toContainText("Ahmed");
  await expect(cards.first()).not.toContainText("Saad");
  // No emails anywhere in the page, not even hidden in its data.
  const html = await page.content();
  expect(html).not.toContain(ownerEmail);
  await expectNoSidewaysScroll(page);
});

test("desktop keeps the top menu and the header buttons; no tab bar", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const { ownerEmail, productId } = await makeShop(id, `Desk Shop ${id}`);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 800 } })
  ).newPage();
  await logIn(page, ownerEmail, "en");

  const nav = page.getByRole("navigation", { name: "Main menu" });
  await expect(nav).toHaveCount(1);
  await expect(nav.getByRole("link")).toHaveText([
    "Dashboard",
    "Quick sale",
    "Products",
    "Low stock",
    "Sales",
    "Reports",
    "Approvals",
    "Purchases",
    "Contacts",
    "Staff",
    "Settings",
  ]);
  expect((await nav.boundingBox())!.y).toBeLessThan(200); // at the top
  await expect(
    page.getByRole("banner").getByRole("button", { name: "Log out" }),
  ).toBeVisible();

  await page.goto(`/app/products/${productId}`);
  await expect(
    page.getByRole("table", { name: "Stock history" }).getByRole("row"),
  ).toHaveCount(3);
  await expect(page.getByRole("list", { name: "Stock history" })).toHaveCount(
    0,
  );
});

test("two shops on a phone: the open shop's long name is shown whole", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const longName = `Al Amal Mobiles and Accessories Downtown ${id}`;
  const { ownerEmail } = await makeShop(id, longName);
  const owner = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(longName)}`,
    ),
  );
  expect(owner).toHaveLength(1);
  // A second shop for the same owner.
  const [second] = rowsOf(
    await asAdmin("POST", "shops", { name: `Second ${id}` }),
  );
  const ownerId = rowsOf(
    await asAdmin(
      "GET",
      `shop_members?select=user_id&shop_id=eq.${owner[0].id}&role=eq.owner`,
    ),
  )[0].user_id;
  await asAdmin("POST", "shop_members", {
    shop_id: second.id,
    user_id: ownerId,
    role: "owner",
  });

  const page = await newPhonePage(browser);
  const setLocale = (value: string) =>
    page.context().addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(ownerEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  // 2+ shops: choose one first (T-ACC-15).
  await page.getByRole("button", { name: new RegExp(longName) }).click();
  await expect(page).toHaveURL(/\/app$/);

  const name = page.getByRole("banner").locator("p", { hasText: longName });
  await expect(name).toBeVisible();
  expect(
    await name.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        getComputedStyle(el).textOverflow !== "ellipsis",
    ),
  ).toBe(true);
  // The switcher is still there to change shop.
  await expect(page.getByRole("banner").getByRole("combobox")).toBeVisible();
  await expectNoSidewaysScroll(page);
});
