import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-SAL-1 (#27): quotation → order → invoice on the screen. Needs local
// Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Sales ${id}`;
  const owner = await signUp(
    `sales-owner-${id}@example.com`,
    { shop_name: name, full_name: "Ahmed Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const [karim, sara] = await Promise.all(
    ["Karim Nabil", "Sara Ali"].map(async (full_name, i) => {
      const { user } = await signUp(
        `sales-cashier${i}-${id}@example.com`,
        { full_name },
        password,
      );
      await asAdmin("POST", "shop_members", {
        shop_id: shopId,
        user_id: user!.id,
        role: "cashier",
      });
      return user!.email!;
    }),
  );
  await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
  });
  const products = rowsOf(
    await asAdmin("POST", "products", [
      {
        shop_id: shopId,
        name_en: "Tea",
        name_ar: "شاي",
        barcode: "6221000000017",
        sale_price: 1050,
        unit: "piece",
        min_stock: 8,
      },
      {
        shop_id: shopId,
        name_en: "Rice",
        name_ar: "أرز",
        barcode: null,
        sale_price: 4000,
        unit: "kg",
        min_stock: 0,
      },
    ]),
  );
  const [tea, rice] = products.map((p) => p.id as string);
  await asAdmin(
    "POST",
    "stock_movements",
    [tea, rice].map((product_id) => ({
      shop_id: shopId,
      product_id,
      qty: 10,
      type: "opening",
    })),
  );
  return { shopId, tea, owner: owner.user!.email!, karim, sara };
}

async function logIn(browser: Browser, email: string, width = 1280) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
  });
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  return page;
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function pickCustomer(page: Page) {
  await page.getByLabel("Find a customer by name or phone").fill("mahm");
  await page.getByRole("button", { name: /Ustaz Mahmoud/ }).click();
}

const scanBox = (page: Page) =>
  page.getByRole("searchbox", { name: /Find a product/ });

/** Scan tea `qty` times, save, and open the quotation. */
async function quoteTea(page: Page, qty: string) {
  await page.goto("/app/sales/new");
  await pickCustomer(page);
  await scanBox(page).fill("6221000000017");
  await scanBox(page).press("Enter");
  await page.getByLabel("Quantity of Tea").fill(qty);
  await button(page, "Save quotation").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Q-");
}

test("a quotation becomes an order, then an invoice, and the stock goes out", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page
    .getByRole("navigation", { name: "Main menu" })
    .getByRole("link", { name: "Sales" })
    .click();
  await page.getByRole("link", { name: "Make your first quotation" }).click();

  // Nothing filled in: it says what's missing.
  await button(page, "Save quotation").click();
  await expect(page.getByText("Choose a customer").first()).toBeVisible();

  await pickCustomer(page);
  // The same barcode scanned twice: one line, quantity 2.
  for (const qty of ["1", "2"]) {
    await scanBox(page).fill("6221000000017");
    await scanBox(page).press("Enter");
    await expect(page.getByLabel("Quantity of Tea")).toHaveValue(qty);
  }
  await expect(scanBox(page)).toHaveValue("");
  await scanBox(page).fill("ric");
  await page.getByRole("button", { name: /Rice/ }).click();

  // Half a piece is refused; half a kilo isn't.
  await page.getByLabel("Quantity of Tea").fill("1.5");
  await page.getByLabel("Quantity of Rice").fill("1.5");
  await expect(page.getByText(/sold in whole units/)).toHaveCount(1);
  await button(page, "Save quotation").click();
  await expect(page.getByLabel("Quantity of Tea")).toBeFocused();
  await page.getByLabel("Quantity of Tea").fill("3");
  await expect(page.getByText("EGP 91.50")).toBeVisible();
  await button(page, "Save quotation").click();

  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText(/Quotation Q-0001\s*Draft/);
  await expect(page.getByText("Ahmed Samy")).toBeVisible();

  // Edit it: the lines are still there.
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Quantity of Tea").fill("4");
  await button(page, "Save quotation").click();
  await expect(title).toHaveText(/Q-0001/);
  await expect(page.getByText("EGP 102.00")).toBeVisible();

  await button(page, "Confirm order").click();
  await expect(title).toHaveText(/Order SO-0001\s*Confirmed/);
  await expect(page.getByText("EGP 102.00")).toBeVisible();
  await button(page, "Create invoice").click();
  await expect(title).toHaveText(/Invoice INV-0001\s*Posted/);
  await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);

  // Its address can't be edited either.
  await page.goto(`${page.url()}/edit`);
  await expect(page).not.toHaveURL(/edit/);

  // The stock went out, and the low-stock alert heard about it (6 <= 8).
  await page.goto(`/app/products/${shop.tea}`);
  const history = page.getByRole("table", { name: "Stock history" });
  await expect(history).toContainText("-4");
  await expect(history).toContainText("Sale");
  await page.goto("/app/low-stock");
  await expect(page.getByRole("main")).toContainText("Tea");

  // Cancel the invoice: the stock is back, and the order can be invoiced again.
  await page.goto("/app/sales?type=invoice");
  await page.getByRole("link", { name: "INV-0001" }).click();
  await button(page, "Cancel invoice").click();
  await button(page, "No, keep it").click();
  await expect(title).toHaveText(/Posted/);
  await button(page, "Cancel invoice").click();
  await button(page, "Yes, cancel it").click();
  await expect(title).toHaveText(/INV-0001\s*Cancelled/);
  await page.getByRole("link", { name: /SO-0001/ }).click();
  await button(page, "Create invoice").click();
  await expect(title).toHaveText(/INV-0002/);
  await page.goto(`/app/products/${shop.tea}`);
  await expect(history).toContainText("Invoice cancelled");
});

test("a cashier: only their own sales, not enough stock, no cancelled invoices", async ({
  browser,
}) => {
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim, 390);
  await quoteTea(karim, "12");
  const quotation = karim.url();
  await button(karim, "Confirm order").click();
  await expect(karim.getByText("Only 10 available for Tea.")).toBeVisible();

  await quoteTea(karim, "2");
  await button(karim, "Confirm order").click();
  await button(karim, "Create invoice").click();
  await expect(karim.getByRole("heading", { level: 1 })).toContainText(
    "INV-0001",
  );
  await expect(button(karim, "Cancel invoice")).toHaveCount(0);
  // Nothing wider than the phone.
  expect(
    await karim.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);

  // Sara sees none of it (D4).
  const sara = await logIn(browser, shop.sara);
  await sara.goto("/app/sales");
  await expect(sara.getByText("No sales yet")).toBeVisible();
  await sara.goto(quotation);
  await expect(sara.getByText("Q-0001")).toHaveCount(0);
  // The owner sees who sold.
  const owner = await logIn(browser, shop.owner);
  await owner.goto(quotation);
  await expect(owner.getByText("Karim Nabil")).toBeVisible();
});

test("an order holds its stock: on the screens, and for the next order", async ({
  browser,
}) => {
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim, 390);
  await quoteTea(karim, "4");
  await button(karim, "Confirm order").click();
  const title = karim.getByRole("heading", { level: 1 });
  await expect(title).toContainText("SO-0001");
  const order = karim.url();

  // The product page. Sara didn't sell it, but must know what is left.
  const sara = await logIn(browser, shop.sara);
  const card = sara.getByRole("region", { name: "On hand" });
  const teaCard = async (onHand: string, reserved: string, free: string) => {
    await sara.goto(`/app/products/${shop.tea}`);
    await expect(card.locator("p").first()).toContainText(onHand);
    await expect(card.locator("dd")).toHaveText([reserved, free]);
  };
  await teaCard("10", "4", "6");
  // The products list, on a computer and on a phone.
  await sara.goto("/app/products");
  await expect(
    sara.getByRole("row", { name: /Tea/ }).getByRole("cell"),
  ).toContainText(["Tea", "", "", "10.50", "10 Piece", "6 Piece"]);
  await karim.goto("/app/products");
  await expect(
    karim.getByRole("listitem").filter({ hasText: "Tea" }),
  ).toContainText("6 available");
  await expect(
    karim.getByRole("listitem").filter({ hasText: "Rice" }),
  ).not.toContainText("available");

  await quoteTea(sara, "7");
  await button(sara, "Confirm order").click();
  await expect(sara.getByText("Only 6 available for Tea.")).toBeVisible();

  // The customer changed their mind: all 10 can be sold again.
  await karim.goto(order);
  await button(karim, "Cancel order").click();
  await expect(karim.getByText(/free to sell again/)).toBeVisible();
  await button(karim, "Yes, cancel it").click();
  await expect(title).toHaveText(/Cancelled/);
  await teaCard("10", "0", "10");

  // Held stock got broken: the page says the orders need more than there is.
  await quoteTea(karim, "10");
  await button(karim, "Confirm order").click();
  await expect(title).toContainText("SO-");
  await asAdmin("POST", "stock_movements", {
    shop_id: shop.shopId,
    product_id: shop.tea,
    qty: -3,
    type: "adjustment",
    reason: "damaged",
  });
  await teaCard("7", "10", "-3");
  await expect(card.getByText(/need more than you have/)).toBeVisible();
});

test("two fast taps: one quotation, one order, one invoice", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.goto("/app/sales/new");
  await pickCustomer(page);
  await scanBox(page).fill("6221000000017");
  await scanBox(page).press("Enter");
  await expect(page.getByLabel("Quantity of Tea")).toBeVisible();
  for (const [name, number] of [
    ["Save quotation", "Q-0001"],
    ["Confirm order", "SO-0001"],
    ["Create invoice", "INV-0001"],
  ]) {
    await button(page, name).evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect(page.getByRole("heading", { level: 1 })).toContainText(number);
  }
  const rows = await asAdmin(
    "GET",
    `sales_documents?shop_id=eq.${shop.shopId}&select=type`,
  );
  expect(rowsOf(rows)).toHaveLength(3);
});

// The connection of a busy shop: every answer takes a while.
async function slowAnswers(page: Page, ms: number) {
  await page.route("**/app/sales/**", async (route) => {
    if (route.request().method() === "POST")
      await new Promise((done) => setTimeout(done, ms));
    await route.continue();
  });
}

test("scans faster than the answers: none is cut off, lost or left out", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.goto("/app/sales/new");
  await pickCustomer(page);
  await expect(scanBox(page)).toBeFocused();
  await slowAnswers(page, 700);

  // A scanner types into whatever has the focus, then Enter. The answer to
  // the first one arrives in the middle of the second.
  const scan = async (code: string, delay = 5) => {
    await page.keyboard.type(code, { delay });
    await page.keyboard.press("Enter");
  };
  await scan("6221000000017");
  await scan("6221000000017", 100);
  // Nobody knows this one; the next scan doesn't wait for it.
  await scan("6229999999999");
  await scan("6221000000017");
  // Save waits for the last scan.
  await expect(button(page, "Save quotation")).toBeDisabled();
  await expect(page.getByLabel("Quantity of Tea")).toHaveValue("3");
  await expect(page.getByText("Not added: 6229999999999")).toBeVisible();
  // Typed just before a scan's answer: it's still searched.
  await scan("6221000000017");
  await page.waitForTimeout(600);
  await page.keyboard.type("ric");
  await expect(page.getByRole("button", { name: /Rice/ })).toBeVisible();
  await button(page, "OK").click();
  await expect(page.getByText(/Not added/)).toHaveCount(0);
  await expect(page.getByLabel("Quantity of Tea")).toHaveValue("4");
  await button(page, "Save quotation").click();
  await expect(page.getByText("EGP 42.00").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Q-0001");
});

test("the connection drops on Save: nothing typed is lost, one quotation", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.goto("/app/sales/new");
  await pickCustomer(page);
  await scanBox(page).fill("6221000000017");
  await scanBox(page).press("Enter");
  await page.getByLabel("Quantity of Tea").fill("7");

  // The worst case: it was saved, and only the answer got lost.
  await page.route("**/app/sales/new", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch({ maxRedirects: 0 });
    await route.abort();
  });
  // Twice: Save must still work after each one.
  for (let i = 1; i <= 2; i++) {
    const lost = page.waitForEvent("requestfailed");
    await button(page, "Save quotation").click();
    await lost;
    await expect(page.getByText(/No answer/)).toBeVisible();
  }
  await expect(page.getByLabel("Quantity of Tea")).toHaveValue("7");
  await page.unroute("**/app/sales/new");
  await button(page, "Save quotation").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Q-0001");
  const rows = await asAdmin(
    "GET",
    `sales_documents?shop_id=eq.${shop.shopId}&select=id`,
  );
  expect(rowsOf(rows)).toHaveLength(1);
});

test("a product removed and added again keeps its quoted price, as saved", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await quoteTea(page, "2");
  await asAdmin("PATCH", `products?id=eq.${shop.tea}`, { sale_price: 9900 });
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Remove Tea" }).click();
  await scanBox(page).fill("6221000000017");
  await scanBox(page).press("Enter");
  await expect(page.getByText("EGP 10.50 / piece")).toBeVisible();
  await button(page, "Save quotation").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Q-0001");
  await expect(page.getByText("EGP 10.50").first()).toBeVisible();
});
