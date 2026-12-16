import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-SAL-4 (#30): cash with change, card, split, on account, and paying an
// invoice later. Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const PHONE = "6221000000048"; // 1,000 EGP

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Pay ${id}`;
  const owner = await signUp(
    `pay-owner-${id}@example.com`,
    { shop_name: name, full_name: "Ahmed Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user } = await signUp(
    `pay-cashier-${id}@example.com`,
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
      credit_limit: 150000,
    }),
  )[0].id as string;
  const product = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "Phone",
      name_ar: "موبايل",
      barcode: PHONE,
      sale_price: 100000,
      unit: "piece",
    }),
  )[0].id as string;
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: product,
    qty: 20,
    type: "opening",
  });
  return { shopId, mahmoud, owner: owner.user!.email!, karim: user!.email! };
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
/** One phone in the cart, and the payment open. */
async function openPayment(page: Page) {
  await page.goto("/app/quick-sale");
  const box = page.getByLabel(/Scan or search/);
  await expect(box).toBeEditable();
  await box.fill(PHONE);
  await box.press("Enter");
  await expect(page.getByLabel("Quantity of Phone")).toBeVisible();
  await page.keyboard.press("F9");
  await expect(button(page, "Finish sale")).toBeFocused();
}
async function pickMahmoud(page: Page) {
  await page.getByLabel("Find a customer by name or phone").fill("mahm");
  await page.getByRole("button", { name: /Ustaz Mahmoud/ }).click();
}
const paymentsOf = async (shopId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `payments?shop_id=eq.${shopId}&select=direction,method,amount,received&order=seq`,
    ),
  );
const balanceOf = async (contactId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `contact_ledger?contact_id=eq.${contactId}&select=amount`,
    ),
  ).reduce((sum, l) => sum + Number(l.amount), 0);

test("cash: 1,100 for 1,000 shows 100 change, before and on the receipt", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await openPayment(page);
  const received = page.getByLabel("Cash received");
  await received.fill("abc");
  await button(page, "Finish sale").click();
  await expect(page.getByText(/Enter an amount like/).first()).toBeVisible();
  await received.fill("900");
  await expect(page.getByText(/Left to pay:.*100\.00/)).toBeVisible();
  await button(page, "Finish sale").click();
  await expect(page.getByText(/100\.00 is still left to pay/)).toBeVisible();
  expect(await paymentsOf(shop.shopId)).toEqual([]);

  await received.fill("1100");
  await expect(page.getByText(/Change:.*100\.00/)).toBeVisible();
  // Enter in the box doesn't take the money: it goes to the button.
  await received.press("Enter");
  await expect(button(page, "Finish sale")).toBeFocused();
  expect(await paymentsOf(shop.shopId)).toEqual([]);
  await page.keyboard.press("Enter");
  const receipt = page.getByRole("article");
  await expect(receipt).toContainText(/Cash.*1,100\.00/);
  await expect(receipt).toContainText(/Change.*100\.00/);
  expect(await paymentsOf(shop.shopId)).toEqual([
    { direction: "in", method: "cash", amount: 100000, received: 110000 },
  ]);
});

test("a barcode scanned into the cash box sells nothing", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await openPayment(page);
  await page.getByLabel("Cash received").click();
  await page.keyboard.type(PHONE);
  await page.keyboard.press("Enter");
  await expect(button(page, "Finish sale")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Enter an amount like/).first()).toBeVisible();
  // A short one looks like an amount, but nobody gets that much change.
  await page.getByLabel("Cash received").fill("12345670");
  await expect(page.getByText(/Change:/)).toHaveCount(0);
  await button(page, "Finish sale").click();
  await expect(page.getByText(/too much cash/)).toBeVisible();
  expect(await paymentsOf(shop.shopId)).toEqual([]);
});

test("opened again, the payment is cash again: the last choice is forgotten", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await openPayment(page);
  await button(page, "On account").click();
  await pickMahmoud(page);
  await button(page, "Back to the cart").click();
  await page.keyboard.press("F9");
  await expect(button(page, "Cash")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Finish sale")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article")).not.toContainText("Mahmoud");
  expect(await paymentsOf(shop.shopId)).toMatchObject([
    { method: "cash", amount: 100000 },
  ]);
  expect(await balanceOf(shop.mahmoud)).toBe(0);
});

test("split: 600 cash and 400 card are two payments, and the invoice is paid", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await openPayment(page);
  await button(page, "Split").click();
  const cash = page.getByRole("textbox", { name: "Cash" });
  await expect(cash).toBeFocused();
  await cash.fill("600");
  await expect(page.getByText(/Left to pay:.*400\.00/)).toBeVisible();
  await page.getByRole("textbox", { name: "Card" }).fill("400");
  await expect(page.getByText(/Left to pay/)).toHaveCount(0);
  await button(page, "Finish sale").click();
  await expect(page.getByRole("article")).toContainText(/Card.*400\.00/);
  expect(await paymentsOf(shop.shopId)).toMatchObject([
    { method: "card", amount: 40000 },
    { method: "cash", amount: 60000 },
  ]);
  await page.getByRole("link", { name: "Open the invoice" }).click();
  const payment = page.getByRole("region", { name: "Payment" });
  await expect(payment.getByText("Paid", { exact: true })).toBeVisible();
  await expect(button(page, "Take payment")).toHaveCount(0);
});

test("on account: a customer is required, and owes it; over the limit a cashier stops", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await openPayment(page);
  await button(page, "On account").click();
  const search = page.getByLabel("Find a customer by name or phone");
  await expect(search).toBeFocused();
  await button(page, "Finish sale").click();
  await expect(
    page.getByText("Choose the customer who will owe this"),
  ).toHaveCount(1);
  await expect(search).toBeFocused();
  // Typing a name is not a scan: the payment stays open.
  await search.pressSequentially("mahm");
  await page.getByRole("button", { name: /Ustaz Mahmoud/ }).click();
  await expect(button(page, "Finish sale")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article")).toContainText("Ustaz Mahmoud");
  await expect(page.getByRole("article")).toContainText(
    /On account.*1,000\.00/,
  );
  expect(await paymentsOf(shop.shopId)).toEqual([]);
  expect(await balanceOf(shop.mahmoud)).toBe(100000);

  // Another 1,000 is 500 over his limit of 1,500.
  await openPayment(page);
  await button(page, "On account").click();
  await pickMahmoud(page);
  await button(page, "Finish sale").click();
  await expect(page.getByText(/500\.00 over the customer/)).toBeVisible();
  await expect(page.getByText(/Only the owner or a manager/)).toBeVisible();
  await expect(button(page, "Sell anyway")).toHaveCount(0);
  // 600 in cash now, 400 on account: under the limit.
  await button(page, "Split").click();
  await expect(page.getByText(/over the customer/)).toHaveCount(0);
  await page.getByRole("textbox", { name: "Cash" }).fill("600");
  await page.getByRole("textbox", { name: "On account" }).fill("400");
  await button(page, "Finish sale").click();
  await expect(page.getByRole("article")).toBeVisible();
  expect(await balanceOf(shop.mahmoud)).toBe(140000);

  // The owner may go on, with a button of its own.
  const owner = await logIn(browser, shop.owner);
  await openPayment(owner);
  await button(owner, "On account").click();
  await pickMahmoud(owner);
  await button(owner, "Finish sale").click();
  await button(owner, "Sell anyway").click();
  await expect(owner.getByRole("article")).toBeVisible();
  expect(await balanceOf(shop.mahmoud)).toBe(240000);
});

test("an order's invoice: owed, paid in two parts, cancelled", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner, { width: 390 });
  const quote = async (qty: string) => {
    await page.goto("/app/sales/new");
    await pickMahmoud(page);
    const products = page.getByRole("searchbox", { name: /Find a product/ });
    await products.fill(PHONE);
    await products.press("Enter");
    await page.getByLabel("Quantity of Phone").fill(qty);
    await button(page, "Save quotation").click();
    await button(page, "Confirm order").click();
    await button(page, "Create invoice").click();
  };
  const title = page.getByRole("heading", { level: 1 });
  await quote("1");
  await expect(title).toContainText("INV-0001");
  const payment = page.getByRole("region", { name: "Payment" });
  await expect(payment).toContainText("Not paid");
  expect(await balanceOf(shop.mahmoud)).toBe(100000);

  await payment.getByLabel("Cash received").fill("600");
  await button(page, "Take payment").click();
  await expect(payment).toContainText("Partly paid");
  await expect(payment).toContainText(/Left to pay.*400\.00/);
  // The next payment starts empty.
  await expect(payment.getByLabel("Cash received")).toHaveValue("");
  await button(page, "Card").click();
  await payment.getByLabel("Amount").fill("401");
  await button(page, "Take payment").click();
  await expect(payment).toContainText("This is more than is left to pay");
  // Empty = all of it. Two fast taps are one payment.
  await payment.getByLabel("Amount").fill("");
  await button(page, "Take payment").evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(payment.getByText("Left to pay")).toHaveCount(0);
  await expect(payment.getByText("Paid", { exact: true })).toBeVisible();
  expect(await paymentsOf(shop.shopId)).toMatchObject([
    { method: "cash", amount: 60000 },
    { method: "card", amount: 40000 },
  ]);
  expect(await balanceOf(shop.mahmoud)).toBe(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);

  await button(page, "Cancel invoice").click();
  await expect(
    page.getByText(/Give the customer.*1,000\.00.*back/),
  ).toBeVisible();
  await button(page, "Yes, cancel it").click();
  await expect(title).toContainText("Cancelled");
  await expect(payment).toContainText("Cash, given back");
  expect(await balanceOf(shop.mahmoud)).toBe(0);

  // 2,000 on a limit of 1,500: the warning, then the owner goes on.
  await quote("2");
  await expect(page.getByText(/500\.00 over the customer/)).toBeVisible();
  await button(page, "Create it anyway").click();
  await expect(title).toContainText("INV-0002");
});

test("a payment's answer gets lost: trying again saves it once", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await openPayment(page);
  await button(page, "On account").click();
  await pickMahmoud(page);
  await button(page, "Finish sale").click();
  await page.getByRole("link", { name: "Open the invoice" }).click();
  const payment = page.getByRole("region", { name: "Payment" });
  await payment.getByLabel("Cash received").fill("250");
  await page.route("**/app/sales/*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    await route.abort();
  });
  await button(page, "Take payment").click();
  await expect(
    page.getByText(/don't know if this payment was saved/),
  ).toBeVisible();
  await expect(payment.getByLabel("Cash received")).toBeDisabled();
  await page.unroute("**/app/sales/*");
  // Refused before the database is asked: we still don't know.
  const other = await makeShop();
  const { user_id } = rowsOf(
    await asAdmin(
      "GET",
      `shop_members?shop_id=eq.${shop.shopId}&role=eq.cashier&select=user_id`,
    ),
  )[0];
  await asAdmin("POST", "shop_members", {
    shop_id: other.shopId,
    user_id,
    role: "cashier",
  });
  const openShop = (value: string) =>
    page.context().addCookies([{ name: "active_shop", value, url: origin }]);
  await openShop(other.shopId);
  await button(page, "Try again").click();
  await expect(page.getByText(/This page is for another shop/)).toBeVisible();
  await expect(payment.getByLabel("Cash received")).toBeDisabled();
  await openShop(shop.shopId);
  await button(page, "Try again").click();
  await expect(payment).toContainText("Partly paid");
  expect(await paymentsOf(shop.shopId)).toHaveLength(1);
});

test("Arabic on a phone: everything fits and is big enough to tap", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim, { width: 375, locale: "ar" });
  await page.goto("/app/quick-sale");
  const box = page.getByRole("searchbox");
  await expect(box).toBeEditable();
  await box.fill(PHONE);
  await box.press("Enter");
  await expect(page.getByLabel("كمية موبايل")).toBeVisible();
  await button(page, "ادفع").click();
  await button(page, "قسّم الدفع").click();
  await page.getByRole("textbox", { name: "كاش" }).fill("٦٠٠");
  await page.getByRole("textbox", { name: "آجل" }).fill("٤٠٠");
  for (const b of await page.locator("main button:visible").all()) {
    const size = (await b.boundingBox())!;
    const name = await b.innerText();
    expect(size.height, name).toBeGreaterThanOrEqual(44);
    expect(size.width, name).toBeGreaterThanOrEqual(44);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
