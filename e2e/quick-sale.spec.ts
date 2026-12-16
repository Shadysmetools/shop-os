import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-SAL-3 (#29): scan → pay → receipt, as a cashier. Needs local Supabase
// (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const TEA = "6221000000017";
const CASE = "6221000000024";
const RICE = "6221000000031";

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Quick ${id}`;
  await signUp(
    `quick-owner-${id}@example.com`,
    { shop_name: name, full_name: "Ahmed Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user } = await signUp(
    `quick-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: user!.id,
    role: "cashier",
  });
  const product = (
    name_en: string,
    name_ar: string,
    barcode: string,
    sale_price: number,
    unit = "piece",
  ) => ({ shop_id: shopId, name_en, name_ar, barcode, sale_price, unit });
  const [tea, phoneCase, rice] = rowsOf(
    await asAdmin("POST", "products", [
      product("Tea", "شاي", TEA, 1050),
      product("Phone case", "جراب", CASE, 15000),
      product("Rice", "أرز", RICE, 4000, "kg"),
    ]),
  ).map((p) => p.id as string);
  const opening = (product_id: string, qty: number) => ({
    shop_id: shopId,
    product_id,
    qty,
    type: "opening",
  });
  await asAdmin("POST", "stock_movements", [
    opening(tea, 10),
    opening(phoneCase, 1),
    opening(rice, 5),
  ]);
  return {
    shopId,
    name,
    tea,
    phoneCase,
    karim: user!.email!,
    karimId: user!.id,
  };
}

async function openQuickSale(
  browser: Browser,
  email: string,
  { width = 1280, height = 800, locale = "en" } = {},
) {
  const context = await browser.newContext({ viewport: { width, height } });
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
  await page.goto("/app/quick-sale");
  await expect(scanBox(page)).toBeFocused();
  await expect(scanBox(page)).toBeEditable();
  return page;
}

const scanBox = (page: Page) => page.getByRole("searchbox");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const qtyOf = (page: Page, name: string) =>
  page.getByLabel(`Quantity of ${name}`);
const total = (page: Page) =>
  page.getByRole("region", { name: "Cart" }).getByRole("status");
/** What a scanner does: it types wherever the focus is, then Enter. */
async function scan(page: Page, barcode: string) {
  await page.keyboard.type(barcode);
  await page.keyboard.press("Enter");
}
const invoicesOf = async (shopId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `sales_documents?shop_id=eq.${shopId}&select=type,number,total&order=number`,
    ),
  );

test("only the keyboard: scan, scan, F9, Enter, and the receipt opens", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await openQuickSale(browser, shop.karim);

  // Nothing scanned yet: it says so.
  await page.keyboard.press("F9");
  await expect(page.getByText("Add at least one product")).toBeVisible();

  await scan(page, TEA);
  await expect(total(page)).toContainText("10.50");
  await scan(page, CASE);
  await expect(total(page)).toContainText("160.50");
  await scan(page, RICE);
  await expect(total(page)).toContainText("200.50");
  // The same one again: one more of it, not another line.
  await scan(page, TEA);
  await expect(qtyOf(page, "Tea")).toHaveValue("2");
  await expect(total(page)).toContainText("211.00");
  await expect(
    page.getByRole("list", { name: "Cart" }).getByRole("listitem"),
  ).toHaveCount(3);

  // Payment is open and one more scan comes: it is added, and its Enter
  // doesn't take the cash.
  await page.keyboard.press("F9");
  await expect(button(page, "Finish sale")).toBeFocused();
  await scan(page, TEA);
  await expect(qtyOf(page, "Tea")).toHaveValue("3");
  await expect(button(page, "Finish sale")).toHaveCount(0);

  await page.keyboard.press("F9");
  await expect(button(page, "Finish sale")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/receipt$/);
  const receipt = page.getByRole("article", { name: "Receipt INV-0001" });
  await expect(receipt).toContainText(shop.name);
  await expect(receipt).toContainText("221.50");
  await expect(receipt).toContainText("Cash");
  expect(await invoicesOf(shop.shopId)).toEqual([
    { type: "invoice", number: "INV-0001", total: 22150 },
  ]);

  // Enter prints: only the receipt, without the menus and buttons.
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "");
  });
  await expect(button(page, "Print receipt")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("body[data-printed]")).toHaveCount(1);
  await page.emulateMedia({ media: "print" });
  await expect(receipt).toBeVisible();
  for (const hidden of [
    button(page, "Print receipt"),
    page.getByRole("banner"),
    page.getByRole("navigation"),
  ])
    await expect(hidden).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // F2: the next customer, with an empty cart. The stock went down.
  await page.keyboard.press("F2");
  await expect(page.getByText("Scan the first product.")).toBeVisible();
  await expect(scanBox(page)).toBeFocused();
  await scanBox(page).fill("tea");
  await expect(page.getByRole("button", { name: /Tea/ })).toContainText(
    "7 available",
  );

  // The sale is in the list, without a customer, also when there never was a
  // quotation.
  await page.goto("/app/sales");
  await expect(page.getByText("No quotations yet.")).toBeVisible();
  await page.getByRole("link", { name: "Invoices" }).click();
  await page.getByRole("link", { name: "INV-0001" }).click();
  await expect(page.getByText("No customer")).toBeVisible();
  await page.getByRole("link", { name: "Receipt" }).click();
  await expect(receipt).toBeVisible();
});

test("not more than there is, and an unknown barcode", async ({ browser }) => {
  const shop = await makeShop();
  const page = await openQuickSale(browser, shop.karim);
  await scan(page, CASE);
  await expect(qtyOf(page, "Phone case")).toHaveValue("1");
  await scan(page, CASE);
  const notAdded = page
    .getByRole("alert")
    .filter({ hasText: "Only 1 available for Phone case." });
  await expect(notAdded).toBeVisible();
  await expect(qtyOf(page, "Phone case")).toHaveValue("1");
  await scan(page, "6229999999990");
  await expect(page.getByText("Not added: 6229999999990")).toBeVisible();
  await button(page, "OK").click();
  await expect(notAdded).toHaveCount(0);
  await expect(scanBox(page)).toBeFocused();

  // Typed too many: no payment until it's fixed.
  await scanBox(page).fill("");
  await scan(page, TEA);
  await qtyOf(page, "Tea").fill("11");
  await button(page, "Pay").click();
  await expect(qtyOf(page, "Tea")).toBeFocused();
  await expect(page.getByText("Only 10 available for Tea.")).toBeVisible();
  await expect(button(page, "Finish sale")).toHaveCount(0);
  await qtyOf(page, "Tea").fill("2");
  await qtyOf(page, "Tea").press("Enter");
  await expect(scanBox(page)).toBeFocused();

  // Somebody else sold the case meanwhile: nothing is sold.
  await asAdmin("POST", "stock_movements", {
    shop_id: shop.shopId,
    product_id: shop.phoneCase,
    qty: -1,
    type: "adjustment",
    reason: "damaged",
  });
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(
    page.getByText("Only 0 available for Phone case.").first(),
  ).toBeVisible();
  await expect(qtyOf(page, "Phone case")).toBeFocused();
  expect(await invoicesOf(shop.shopId)).toEqual([]);
  await button(page, "Remove Phone case").click();
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(page).toHaveURL(/\/receipt$/);
});

test("a price changed while scanning: the cashier sees the new total first", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await openQuickSale(browser, shop.karim);
  await scan(page, TEA);
  await expect(total(page)).toContainText("10.50");
  await asAdmin("PATCH", `products?id=eq.${shop.tea}`, { sale_price: 1200 });
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(page.getByText(/The new total is.*12\.00/)).toBeVisible();
  await expect(total(page)).toContainText("12.00");
  expect(await invoicesOf(shop.shopId)).toEqual([]);
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(page).toHaveURL(/\/receipt$/);
  expect(await invoicesOf(shop.shopId)).toMatchObject([{ total: 1200 }]);
});

test("the answer gets lost: the cart stays, and trying again sells once", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await openQuickSale(browser, shop.karim);
  await scan(page, TEA);
  await expect(qtyOf(page, "Tea")).toHaveValue("1");
  // The sale reaches the server, but its answer doesn't come back.
  await page.route("**/app/quick-sale", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch({ maxRedirects: 0 });
    await route.abort();
  });
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(
    page.getByText(/don't know if this sale was saved/),
  ).toBeVisible();
  // Nothing can change until we know.
  await expect(qtyOf(page, "Tea")).toBeDisabled();
  await expect(scanBox(page)).toBeDisabled();
  await expect(button(page, "Back to the cart")).toHaveCount(0);
  await page.unroute("**/app/quick-sale");
  await button(page, "Try again").click();
  await expect(page).toHaveURL(/\/receipt$/);
  expect(await invoicesOf(shop.shopId)).toHaveLength(1);
});

test("F9 right after a scan waits for it; two taps on Finish sell once", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await openQuickSale(browser, shop.karim);
  await scan(page, TEA);
  await expect(qtyOf(page, "Tea")).toHaveValue("1");
  await page.route("**/app/quick-sale", async (route) => {
    if (route.request().method() === "POST")
      await new Promise((done) => setTimeout(done, 700));
    await route.continue();
  });
  await scan(page, CASE);
  await page.keyboard.press("F9");
  await page.keyboard.press("Enter"); // too early: the case isn't there yet
  await expect(qtyOf(page, "Phone case")).toHaveValue("1");
  await button(page, "Finish sale").evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page).toHaveURL(/\/receipt$/);
  expect(await invoicesOf(shop.shopId)).toMatchObject([{ total: 16050 }]);
});

test("at the keyboard: nothing is paid or printed by accident", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await openQuickSale(browser, shop.karim);
  await scan(page, TEA);
  await expect(qtyOf(page, "Tea")).toHaveValue("1");

  // A quantity typed while the payment is open is a quantity, not a scan.
  await button(page, "Pay").click();
  await qtyOf(page, "Tea").click();
  await page.keyboard.type("3");
  await expect(qtyOf(page, "Tea")).toHaveValue("3");
  await expect(scanBox(page)).toHaveValue("");
  await expect(button(page, "Finish sale")).toHaveCount(0);

  // Enter held down on Pay opens the payment, and doesn't take the cash.
  await button(page, "Pay").focus();
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(button(page, "Finish sale")).toBeFocused();
  expect(await invoicesOf(shop.shopId)).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/receipt$/);

  // The next customer's product is scanned on the receipt: it isn't printed.
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "");
  });
  await expect(button(page, "Print receipt")).toBeFocused();
  await scan(page, TEA);
  await expect(page.locator("body[data-printed]")).toHaveCount(0);
  await button(page, "Print receipt").click();
  await expect(page.locator("body[data-printed]")).toHaveCount(1);

  // Another cashier can't open it (D4).
  const other = await makeShop();
  await asAdmin("POST", "shop_members", {
    shop_id: shop.shopId,
    user_id: other.karimId,
    role: "cashier",
  });
  await asAdmin(
    "DELETE",
    `shop_members?shop_id=eq.${other.shopId}&user_id=eq.${other.karimId}`,
  );
  const sara = await openQuickSale(browser, other.karim);
  await sara.goto(page.url());
  await expect(sara.getByRole("article")).toHaveCount(0);
  await expect(sara.getByText("221.50")).toHaveCount(0);
  await expect(sara.getByText("404")).toBeVisible();
});

test("switched shop in another tab: nothing is sold, and the cart isn't locked", async ({
  browser,
}) => {
  const shop = await makeShop();
  const second = await makeShop();
  const page = await openQuickSale(browser, shop.karim);
  await scan(page, TEA);
  await expect(qtyOf(page, "Tea")).toHaveValue("1");
  await asAdmin("POST", "shop_members", {
    shop_id: second.shopId,
    user_id: shop.karimId,
    role: "cashier",
  });
  const openShop = (value: string) =>
    page.context().addCookies([{ name: "active_shop", value, url: origin }]);
  await openShop(second.shopId);
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(page.getByText(/This page is for another shop/)).toBeVisible();
  await expect(qtyOf(page, "Tea")).toBeEnabled();
  await openShop(shop.shopId);
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(page).toHaveURL(/\/receipt$/);
  expect(await invoicesOf(second.shopId)).toEqual([]);
});

test("Arabic on a tablet and a phone: fits, and every button is big enough", async ({
  browser,
}) => {
  const shop = await makeShop();
  for (const [width, height] of [
    [768, 1024],
    [375, 740],
  ]) {
    const page = await openQuickSale(browser, shop.karim, {
      width,
      height,
      locale: "ar",
    });
    await scan(page, TEA);
    await expect(page.getByLabel("كمية شاي")).toHaveValue("1");
    await button(page, "زوّد واحد شاي").click();
    await expect(page.getByLabel("كمية شاي")).toHaveValue("2");
    await button(page, "نقّص واحد شاي").click();
    await expect(page.getByLabel("كمية شاي")).toHaveValue("1");
    await button(page, "ادفع").click();
    await expect(button(page, "خلّص البيعة")).toBeVisible();
    for (const b of await page.locator("main button:visible").all()) {
      const box = (await b.boundingBox())!;
      const name = await b.innerText();
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await button(page, "خلّص البيعة").click();
    await expect(page.getByRole("article")).toContainText("شكرا لزيارتكم");
  }
});
