import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-SAL-5 (#31): discounts, and the owner's approval over 20% (D1). Needs
// local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const CASE = "6221000000024";

/** A phone case for 1,000.00 that costs 700.00, 10 in stock. */
async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Discounts ${id}`;
  const owner = await signUp(
    `discounts-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hoda Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const staff = async (role: string, full_name: string) => {
    const { user } = await signUp(
      `discounts-${role}-${id}@example.com`,
      { full_name },
      password,
    );
    await asAdmin("POST", "shop_members", {
      shop_id: shopId,
      user_id: user!.id,
      role,
    });
    return user!.email!;
  };
  const karim = await staff("cashier", "Karim Nabil");
  const sara = await staff("manager", "Sara Ali");
  await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
  });
  const [product] = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "Phone case",
      name_ar: "جراب",
      barcode: CASE,
      sale_price: 100000,
    }),
  );
  await asAdmin("PATCH", `product_costs?product_id=eq.${product.id}`, {
    cost_price: 70000,
  });
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: product.id,
    qty: 10,
    type: "opening",
  });
  return { shopId, owner: owner.user!.email!, karim, sara };
}

async function logIn(
  browser: Browser,
  email: string,
  { width = 1280, locale = "en" } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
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
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const scanBox = (page: Page) => page.locator("#productSearch");
async function scan(page: Page) {
  await expect(scanBox(page)).toBeEditable();
  await scanBox(page).fill(CASE);
  await scanBox(page).press("Enter");
}
async function pickCustomer(page: Page) {
  await page.locator("#customerSearch").fill("mahm");
  await page.getByRole("button", { name: /Ustaz Mahmoud/ }).click();
}
const lineDiscount = (page: Page) => page.getByLabel("Discount on Phone case");
const saleDiscount = (page: Page) => page.getByLabel("Discount on the whole");

async function quote(page: Page, discount: string) {
  await page.goto("/app/sales/new");
  await pickCustomer(page);
  await scan(page);
  await lineDiscount(page).fill(discount);
  await button(page, "Save quotation").click();
  await expect(title(page)).toContainText("Q-");
}
const documents = async (shopId: string, type: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `sales_documents?shop_id=eq.${shopId}&type=eq.${type}&select=status,total&order=number`,
    ),
  );

test("25% by a cashier waits for the owner; a manager can't approve it", async ({
  browser,
}) => {
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim);
  await karim.goto("/app/sales/new");
  await pickCustomer(karim);
  await scan(karim);
  await lineDiscount(karim).fill("25");
  await expect(karim.getByText("needs the owner's approval")).toBeVisible();
  await expect(karim.getByText("EGP 750.00").first()).toBeVisible();
  await button(karim, "Save quotation").click();
  await expect(title(karim)).toContainText("Q-0001");
  await button(karim, "Ask the owner").click();
  await expect(title(karim)).toContainText("SO-0001");
  await expect(title(karim)).toContainText("Waiting for approval");
  await expect(button(karim, "Create invoice")).toHaveCount(0);
  const order = karim.url();

  // A manager sees the order, and nothing to decide with.
  const sara = await logIn(browser, shop.sara);
  const saraMenu = sara.getByRole("navigation", { name: "Main menu" });
  await expect(saraMenu.getByRole("link", { name: "Sales" })).toBeVisible();
  await expect(saraMenu.getByRole("link", { name: /Approvals/ })).toHaveCount(
    0,
  );
  await sara.goto("/app/approvals");
  await expect(title(sara)).toHaveText("Not allowed");
  await sara.goto(order);
  await expect(title(sara)).toContainText("Waiting for approval");
  await expect(button(sara, "Approve")).toHaveCount(0);

  // The owner, on her phone: the badge, then who, how much and what's left.
  const hoda = await logIn(browser, shop.owner, { width: 390 });
  await hoda
    .getByRole("navigation", { name: "Main menu" })
    .getByRole("link", { name: "More, Approvals: 1 waiting" })
    .click();
  await hoda
    .getByRole("link", { name: "Approvals: 1 waiting", exact: true })
    .click();
  const request = hoda.getByRole("listitem").filter({ hasText: "SO-0001" });
  await expect(request).toContainText("Karim Nabil");
  await expect(request).toContainText("Ustaz Mahmoud");
  await expect(request).toContainText("25%");
  await expect(request).toContainText("30% → 6.7%");
  await button(hoda, "Approve").click();
  await expect(hoda.getByText("Nothing is waiting for you.")).toBeVisible();
  await expect(title(hoda)).toBeFocused();
  await expect(
    hoda
      .getByRole("navigation", { name: "Main menu" })
      .getByRole("link", { name: "More", exact: true }),
  ).toBeVisible();

  await karim.reload();
  await expect(karim.getByText(/Hoda approved the 25% discount/)).toBeVisible();
  await button(karim, "Create invoice").click();
  await expect(title(karim)).toContainText("INV-0001");
  expect(await documents(shop.shopId, "invoice")).toEqual([
    { status: "posted", total: 75000 },
  ]);
});

test("the owner says no: a message, and the same quotation again with 20%", async ({
  browser,
}) => {
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim);
  await quote(karim, "20.01");
  const quotation = karim.url();
  await button(karim, "Ask the owner").click();
  await expect(title(karim)).toContainText("Waiting for approval");

  const hoda = await logIn(browser, shop.owner);
  await hoda.goto(karim.url());
  await button(hoda, "Reject").click();
  await expect(title(hoda)).toContainText("Cancelled");

  await karim.goto(quotation);
  await expect(karim.getByText(/Hoda said no to the 20.01%/)).toBeVisible();
  await karim.getByRole("link", { name: "Edit" }).click();
  await expect(lineDiscount(karim)).toHaveValue("20.01");
  await lineDiscount(karim).fill("20");
  await expect(karim.getByText("needs the owner's approval")).toHaveCount(0);
  await button(karim, "Save quotation").click();
  await button(karim, "Confirm order").click();
  await expect(title(karim)).toContainText("SO-0002");
  await expect(title(karim)).toContainText("Confirmed");
});

test("a cashier takes the request back", async ({ browser }) => {
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim);
  await quote(karim, "30");
  await button(karim, "Ask the owner").click();
  await button(karim, "Take the request back").click();
  await button(karim, "Yes, take it back").click();
  await expect(title(karim)).toContainText("Cancelled");
  expect(await documents(shop.shopId, "quotation")).toMatchObject([
    { status: "draft" },
  ]);
});

test("quick sale: discounts on a line and on the sale, then the receipt", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await page.goto("/app/quick-sale");
  await scan(page);
  await button(page, "Discount on Phone case").click();
  await expect(lineDiscount(page)).toBeFocused();
  // A barcode scanned into it isn't a discount.
  await lineDiscount(page).fill(CASE);
  await expect(page.getByText(/discount from 0 to 100/)).toBeVisible();
  await lineDiscount(page).fill("10");
  await button(page, "Discount on the whole sale").click();
  await saleDiscount(page).fill("10");
  const total = page.getByRole("region", { name: "Cart" }).getByRole("status");
  await expect(total).toContainText("EGP 810.00");
  await button(page, "Pay").click();
  await button(page, "Finish sale").click();
  await expect(page).toHaveURL(/receipt$/);
  const receipt = page.getByRole("article");
  await expect(receipt).toContainText("−10%");
  await expect(receipt).toContainText("EGP 900.00");
  await expect(receipt).toContainText("EGP 810.00");
});

test("a changed discount closes the payment; an empty cart forgets it", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await page.goto("/app/quick-sale");
  await scan(page);
  await button(page, "Discount on the whole sale").click();
  await saleDiscount(page).fill("15");
  await button(page, "Pay").click();
  await expect(button(page, "Finish sale")).toBeVisible();
  // Backspace isn't typing: 15 → 1.
  await saleDiscount(page).press("End");
  await saleDiscount(page).press("Backspace");
  await expect(saleDiscount(page)).toHaveValue("1");
  await expect(button(page, "Finish sale")).toHaveCount(0);
  await expect(button(page, "Pay")).toBeVisible();

  // The next customer's sale starts without it.
  await button(page, "Remove Phone case").click();
  await scan(page);
  await expect(button(page, "Discount on the whole sale")).toBeVisible();
  const total = page.getByRole("region", { name: "Cart" }).getByRole("status");
  await expect(total).toContainText("EGP 1,000.00");
});

test("quick sale over 20%: a cashier asks the owner, once; the owner just sells", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  await page.goto("/app/quick-sale");
  await scan(page);
  await button(page, "Discount on the whole sale").click();
  await saleDiscount(page).fill("25");
  await expect(page.getByText("needs the owner's approval")).toBeVisible();
  await expect(button(page, "Pay")).toHaveCount(0);
  await button(page, "Ask the owner").click();
  await button(page, "Send to the owner").click();
  await expect(page.getByText("Choose a customer")).toBeVisible();
  await pickCustomer(page);

  // The answer gets lost: the same request again, not a second one.
  let lost = false;
  await page.route("**/app/quick-sale", async (route) => {
    if (route.request().method() !== "POST" || lost) return route.continue();
    lost = true;
    await route.fetch({ maxRedirects: 0 }).catch(() => {});
    await route.abort();
  });
  await button(page, "Send to the owner").click();
  await button(page, "Try again").click();
  await expect(title(page)).toContainText("SO-0001");
  await expect(title(page)).toContainText("Waiting for approval");
  expect(await documents(shop.shopId, "order")).toEqual([
    { status: "pending", total: 75000 },
  ]);

  const hoda = await logIn(browser, shop.owner);
  await hoda.goto("/app/quick-sale");
  await scan(hoda);
  await button(hoda, "Discount on the whole sale").click();
  await saleDiscount(hoda).fill("25");
  await button(hoda, "Pay").click();
  await button(hoda, "Finish sale").click();
  await expect(hoda).toHaveURL(/receipt$/);
  expect(await documents(shop.shopId, "invoice")).toEqual([
    { status: "posted", total: 75000 },
  ]);
});

test("Arabic on a phone: fits, and the buttons are big enough", async ({
  browser,
}) => {
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim);
  await quote(karim, "100");
  await button(karim, "Ask the owner").click();
  await expect(title(karim)).toContainText("SO-0001");

  const page = await logIn(browser, shop.owner, { width: 360, locale: "ar" });
  const fits = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  await page.goto("/app/approvals");
  for (const name of ["وافق", "ارفض"]) {
    const box = await button(page, name).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await fits();
  await page.goto("/app/quick-sale");
  await scan(page);
  await button(page, "خصم على جراب").click();
  await page.getByLabel("خصم على جراب").fill("5");
  await fits();
  await page.goto(karim.url());
  await fits();
});
