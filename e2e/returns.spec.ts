import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-SAL-6 (#32): items of an invoice come back: the stock, the refund and the
// customer's balance. Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const PADS = "6221000000062"; // 500 EGP

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Return ${id}`;
  const owner = await signUp(
    `return-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hany Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user } = await signUp(
    `return-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: user!.id,
    role: "cashier",
  });
  const mahmoud = rowsOf(
    await asAdmin("POST", "contacts", {
      shop_id: shopId,
      name: "Ustaz Mahmoud",
      phone: "+201001234567",
    }),
  )[0].id as string;
  const product = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "Brake pads",
      name_ar: "تيل فرامل",
      barcode: PADS,
      sale_price: 50000,
      unit: "piece",
    }),
  )[0].id as string;
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: product,
    qty: 20,
    type: "opening",
  });
  return {
    shopId,
    mahmoud,
    product,
    owner: owner.user!.email!,
    karim: user!.email!,
  };
}

async function logIn(
  browser: Browser,
  email: string,
  { width = 1280, locale = "en" } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
  });
  const language = (value: string) =>
    context.addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await language("en");
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await language(locale);
  return page;
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** Sells brake pads at the counter and opens the invoice. */
async function sell(page: Page, { qty = "3", onAccount = false } = {}) {
  await page.goto("/app/quick-sale");
  const box = page.getByLabel(/Scan or search/);
  await expect(box).toBeEditable();
  await box.fill(PADS);
  await box.press("Enter");
  await page.getByLabel("Quantity of Brake pads").fill(qty);
  await page.keyboard.press("F9");
  if (onAccount) {
    await button(page, "On account").click();
    await page.getByLabel("Find a customer by name or phone").fill("mahm");
    await page.getByRole("button", { name: /Ustaz Mahmoud/ }).click();
  }
  await button(page, "Finish sale").click();
  await page.getByRole("link", { name: "Open the invoice" }).click();
  await page.waitForURL(/\/app\/sales\/[0-9a-f-]+$/);
}
const openReturn = (page: Page) =>
  page.getByRole("link", { name: "Return items" }).click();
const howMany = (page: Page) =>
  page.getByLabel("How many Brake pads came back?");

const movementsOf = async (product: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `stock_movements?product_id=eq.${product}&type=eq.returned&select=qty`,
    ),
  ).map((m) => Number(m.qty));
const paymentsOf = async (shopId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `payments?shop_id=eq.${shopId}&select=direction,method,amount&order=seq`,
    ),
  );
const balanceOf = async (contactId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `contact_ledger?contact_id=eq.${contactId}&select=amount`,
    ),
  ).reduce((sum, l) => sum + Number(l.amount), 0);

test("a cash sale: 1 of 3 comes back, the cash goes out, never more than 3", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await sell(page);
  await openReturn(page);

  // Nothing typed, then no reason.
  await button(page, "Save return").click();
  await expect(page.getByText("Type how many came back")).toBeVisible();
  await expect(howMany(page)).toBeFocused();
  await howMany(page).fill("4");
  await expect(page.getByText("You can return at most 3")).toBeVisible();
  await button(page, "Save return").click();
  await expect(page.getByText("Fix what is marked in red")).toBeVisible();
  await howMany(page).fill("1");
  await button(page, "Save return").click();
  await expect(page.getByText("Choose why it came back")).toBeVisible();
  expect(await movementsOf(shop.product)).toEqual([]);

  await button(page, "Faulty").click();
  await expect(
    page.getByText(/Give the customer.*500\.00 in cash/),
  ).toBeVisible();
  // A walk-in has no account to keep it on.
  await expect(button(page, "Keep it on their account")).toHaveCount(0);
  // Two fast taps are one return.
  await button(page, "Save return").evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  const returns = page.getByRole("region", { name: "Returns" });
  await expect(returns).toContainText(/Faulty.*Brake pads × 1.*500\.00/);
  await expect(page.getByRole("region", { name: "Payment" })).toContainText(
    "Cash, given back",
  );
  expect(await movementsOf(shop.product)).toEqual([1]);
  expect(await paymentsOf(shop.shopId)).toEqual([
    { direction: "in", method: "cash", amount: 150000 },
    { direction: "out", method: "cash", amount: 50000 },
  ]);

  // The receipt says it too, and nobody owes anything.
  await page.getByRole("link", { name: "Receipt" }).click();
  const receipt = page.getByRole("article");
  await expect(receipt).toContainText(/Returned.*500\.00/);
  await expect(receipt).toContainText(/Cash, given back.*500\.00/);
  await expect(receipt).not.toContainText("On account");

  // The second time, at most 2.
  await page.getByRole("link", { name: "Open the invoice" }).click();
  await openReturn(page);
  await howMany(page).fill("3");
  await expect(page.getByText("You can return at most 2")).toBeVisible();

  // The product's history: the reason, and who did it.
  await page.goto(`/app/products/${shop.product}`);
  const row = page.getByRole("row", { name: /Returned/ });
  await expect(row).toContainText("+1");
  await expect(row).toContainText("Karim");
});

test("a sale on credit: they owe less, and it can't be cancelled after", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await sell(page, { onAccount: true });
  expect(await balanceOf(shop.mahmoud)).toBe(150000);
  await expect(button(page, "Cancel invoice")).toBeVisible();

  await openReturn(page);
  await howMany(page).fill("1");
  await button(page, "Wrong item").click();
  await expect(
    page.getByText(/500\.00 comes off what they still owe/),
  ).toBeVisible();
  await expect(page.getByText("How do they get the money?")).toHaveCount(0);
  await button(page, "Save return").click();
  const payment = page.getByRole("region", { name: "Payment" });
  await expect(payment).toContainText(/Returned.*500\.00/);
  await expect(payment).toContainText(/Left to pay.*1,000\.00/);
  await expect(button(page, "Cancel invoice")).toHaveCount(0);
  expect(await balanceOf(shop.mahmoud)).toBe(100000);
  expect(await paymentsOf(shop.shopId)).toEqual([]);

  // Empty = all of what is left: 1,000, not 1,500.
  await button(page, "Take payment").click();
  await expect(payment.getByText("Left to pay")).toHaveCount(0);
  await expect(payment.getByText("Paid", { exact: true })).toBeVisible();
  expect(await balanceOf(shop.mahmoud)).toBe(0);

  // Paid by now: the next one can stay on his account.
  await openReturn(page);
  await howMany(page).fill("2");
  await button(page, "Changed their mind").click();
  await button(page, "Keep it on their account").click();
  await expect(page.getByText(/The shop owes it to them/)).toBeVisible();
  await button(page, "Save return").click();
  await expect(payment.getByText("Returned", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Return items" })).toHaveCount(0);
  expect(await balanceOf(shop.mahmoud)).toBe(-100000);
  expect(await paymentsOf(shop.shopId)).toHaveLength(1);

  await page.goto(`/app/contacts/${shop.mahmoud}`);
  await expect(page.getByText("Return", { exact: true })).toHaveCount(2);
});

test("a lost answer: trying again saves the return once", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await sell(page);
  await openReturn(page);
  await howMany(page).fill("2");
  await button(page, "Other reason").click();
  await page.route("**/app/sales/*/return", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    await route.abort();
  });
  await button(page, "Save return").click();
  await expect(
    page.getByText(/don't know if this return was saved/),
  ).toBeVisible();
  await expect(howMany(page)).toBeDisabled();
  await page.unroute("**/app/sales/*/return");
  await button(page, "Try again").click();
  await expect(page.getByRole("region", { name: "Returns" })).toBeVisible();
  expect(await movementsOf(shop.product)).toEqual([2]);
  expect(await paymentsOf(shop.shopId)).toHaveLength(2);
});

test("somebody else returned it meanwhile: the form gets the new numbers", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await sell(page);
  const other = await logIn(browser, shop.owner);
  await other.goto(page.url());
  for (const one of [page, other]) {
    await openReturn(one);
    await howMany(one).fill("2");
    await button(one, "Faulty").click();
  }
  await button(other, "Save return").click();
  await expect(other.getByRole("region", { name: "Returns" })).toBeVisible();
  await button(page, "Save return").click();
  await expect(page.getByText(/This invoice changed/)).toBeVisible();
  await expect(page.getByText("You can return at most 1")).toBeVisible();
  await howMany(page).fill("1");
  await button(page, "Save return").click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Faulty" }),
  ).toHaveCount(2);
  expect((await movementsOf(shop.product)).sort()).toEqual([1, 2]);
});

test("two products: the focus goes to the wrong box, and one that came back meanwhile is left out", async ({
  browser,
}) => {
  const shop = await makeShop();
  const [oil] = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shop.shopId,
      name_en: "Oil",
      name_ar: "زيت",
      barcode: "6221000000079",
      sale_price: 10000,
      unit: "piece",
    }),
  );
  await asAdmin("POST", "stock_movements", {
    shop_id: shop.shopId,
    product_id: oil.id,
    qty: 5,
    type: "opening",
  });
  const page = await logIn(browser, shop.karim);
  await page.goto("/app/quick-sale");
  const box = page.getByLabel(/Scan or search/);
  await expect(box).toBeEditable();
  for (const code of [PADS, "6221000000079"]) {
    await box.fill(code);
    await box.press("Enter");
  }
  await expect(page.getByLabel("Quantity of Oil")).toBeVisible();
  await page.keyboard.press("F9");
  await button(page, "Finish sale").click();
  await page.getByRole("link", { name: "Open the invoice" }).click();
  await page.waitForURL(/\/app\/sales\/[0-9a-f-]+$/);
  const other = await logIn(browser, shop.owner);
  await other.goto(page.url());
  const oilBox = (one: Page) => one.getByLabel("How many Oil came back?");

  await openReturn(page);
  await howMany(page).fill("1");
  await oilBox(page).fill("2");
  await button(page, "Faulty").click();
  await button(page, "Save return").click();
  await expect(oilBox(page)).toBeFocused();
  await oilBox(page).fill("1");

  await openReturn(other);
  await oilBox(other).fill("1");
  await button(other, "Faulty").click();
  await button(other, "Save return").click();
  await expect(other.getByRole("region", { name: "Returns" })).toBeVisible();

  await button(page, "Save return").click();
  await expect(page.getByText(/This invoice changed/)).toBeVisible();
  await expect(page.getByText("All of it is back already.")).toBeVisible();
  await expect(
    page.getByText(/Give the customer.*500\.00 in cash/),
  ).toBeVisible();
  await button(page, "Save return").click();
  await expect(page.getByRole("region", { name: "Payment" })).toContainText(
    "Returned",
  );
  expect(await movementsOf(shop.product)).toEqual([1]);
  expect(await movementsOf(oil.id as string)).toEqual([1]);
});

test("Arabic on a phone: everything fits and is big enough to tap", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner, { width: 360 });
  await sell(page, { onAccount: true });
  await page
    .context()
    .addCookies([{ name: "NEXT_LOCALE", value: "ar", url: origin }]);
  await page.reload();
  await page.getByRole("link", { name: "رجّع منتجات" }).click();
  await page.getByLabel("رجع كام من تيل فرامل؟").fill("١");
  await button(page, "فيه عيب").click();
  await expect(page.getByText(/هيتخصموا من اللي لسه عليه/)).toBeVisible();
  for (const b of await page.locator("main button:visible").all()) {
    const size = (await b.boundingBox())!;
    expect(size.height, await b.innerText()).toBeGreaterThanOrEqual(44);
  }
  const fits = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
  await fits();
  await button(page, "احفظ المرتجع").click();
  await expect(page.getByRole("region", { name: "المرتجعات" })).toBeVisible();
  await fits();
  expect(await movementsOf(shop.product)).toEqual([1]);
});
