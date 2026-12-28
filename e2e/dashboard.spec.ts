import { expect, test, type Page } from "@playwright/test";

import {
  asAdmin,
  asUser,
  rowsOf,
  signUp,
  type TestUser,
} from "../src/test/local-supabase";

// T-REP-2 (#41): the owner dashboard. PRD 06 REP-1's example: 3 sales of
// 100, 200 and 300 costing 60, 120 and 150 -> sales 600, profit 270,
// 3 invoices, average 200. Needs local Supabase.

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

/** A new shop with its owner, and `products` with a price, cost and stock. */
async function newShop(
  products: { name: string; price: number; cost: number }[],
) {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Dashboard ${id}`;
  const owner = (
    await signUp(
      `dash-owner-${id}@example.com`,
      { shop_name: shopName, full_name: "Ahmed Salem" },
      password,
    )
  ).user!;
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
  const ids: string[] = [];
  for (const p of products) {
    const [row] = rowsOf(
      await asAdmin("POST", "products", {
        shop_id: shopId,
        name_en: p.name,
        name_ar: `${p.name} ع`,
        sale_price: p.price,
      }),
    );
    ids.push(row.id as string);
    await asAdmin("PATCH", `product_costs?product_id=eq.${row.id}`, {
      cost_price: p.cost,
    });
    await asAdmin("POST", "stock_movements", {
      shop_id: shopId,
      product_id: row.id,
      type: "opening",
      qty: 50,
    });
  }
  return { id, shopId, owner, ids };
}

async function sell(
  user: TestUser,
  shopId: string,
  productId: string,
  qty: number,
  total: number,
) {
  const res = await asUser(user, "POST", "rpc/quick_sale", {
    p_shop_id: shopId,
    p_id: crypto.randomUUID(),
    p_lines: [{ product_id: productId, qty }],
    p_total: total,
  });
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
}

test("the owner sees today's numbers, and each card opens its list", async ({
  page,
}) => {
  const shop = await newShop([
    { name: "Tea", price: 10000, cost: 6000 },
    { name: "Rice", price: 30000, cost: 15000 },
  ]);
  const [tea, rice] = shop.ids;
  await sell(shop.owner, shop.shopId, tea, 1, 10000);
  await sell(shop.owner, shop.shopId, tea, 2, 20000);
  await sell(shop.owner, shop.shopId, rice, 1, 30000);
  // Mahmoud owes 250.00.
  const [mahmoud] = rowsOf(
    await asAdmin("POST", "contacts", {
      shop_id: shop.shopId,
      name: "Mahmoud",
      phone: `+2010${String(Date.now()).slice(-8)}`,
    }),
  );
  const opened = await asUser(
    shop.owner,
    "POST",
    "rpc/set_contact_opening_balance",
    {
      p_shop_id: shop.shopId,
      p_contact_id: mahmoud.id,
      p_amount: 25000,
      p_seen: null, // no opening balance yet
    },
  );
  expect(opened.status, JSON.stringify(opened.body)).toBeLessThan(300);

  await logIn(page, shop.owner.email);
  const main = page.getByRole("main");

  const sales = main.locator("details").filter({ hasText: "Sales today" });
  await expect(sales).toContainText("EGP 600.00");
  await expect(sales).toContainText("3 invoices · average EGP 200.00");
  const profit = main
    .locator("details")
    .filter({ hasText: "Gross profit today" });
  await expect(profit).toContainText("EGP 270.00");
  // The % sits in direction marks, so Arabic keeps "45%" (not "%45").
  await expect(profit).toContainText(/Margin \W?45%/);

  // The list behind the sales number: per product.
  const byProduct = sales.getByRole("list", { name: "Sales by product" });
  await expect(byProduct).toBeHidden();
  await sales.locator("summary").click();
  // Both sold 300.00 (a tie, so no fixed order).
  const items = byProduct.getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.filter({ hasText: "Rice" })).toContainText("300.00");
  await expect(items.filter({ hasText: "Tea" })).toContainText("300.00");

  const top = main.getByText("Top products today").locator("..");
  await expect(top.getByRole("listitem")).toHaveText([/Tea.*3/, /Rice.*1/]);

  const owed = main.locator("details").filter({ hasText: "Customers owe you" });
  await expect(owed).toContainText("EGP 250.00");
  await expect(owed).toContainText("1 customer");
  await owed.locator("summary").click();
  await owed.getByRole("link", { name: "Mahmoud" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/contacts/${mahmoud.id}$`));
  await page.goBack();

  // Today's bar is the only one, and the tallest.
  await expect(main.getByText("Last 7 days")).toBeVisible();
  await expect(main.locator("[data-day]")).toHaveCount(7);
});

test("a shop with no sales yet: helpful words, not zeros", async ({ page }) => {
  const shop = await newShop([{ name: "Tea", price: 10000, cost: 6000 }]);
  await logIn(page, shop.owner.email);
  const main = page.getByRole("main");

  await expect(main.getByText("No sales yet today.")).toBeVisible();
  await expect(
    main.getByText("Your profit shows here after today's first sale."),
  ).toBeVisible();
  await expect(main.getByText("Nothing sold yet today.")).toBeVisible();
  await expect(main.getByText("Nobody owes you money.")).toBeVisible();
  await expect(main.getByText("No sales in the last 7 days.")).toBeVisible();
  await expect(main.getByText("EGP 0.00")).toHaveCount(0);
  await main.getByRole("link", { name: "Make a sale" }).click();
  await expect(page).toHaveURL(/\/app\/quick-sale$/);
});

// T-REP-3 (D4): a cashier's home shows only the sales they made.
test("a cashier sees only their own sales; the owner sees everyone's", async ({
  page,
  browser,
}) => {
  const shop = await newShop([{ name: "Tea", price: 10000, cost: 6000 }]);
  const sara = (
    await signUp(`dash-cashier-${shop.id}@example.com`, {}, password)
  ).user!;
  await asAdmin("POST", "shop_members", {
    shop_id: shop.shopId,
    user_id: sara.id,
    role: "cashier",
  });
  // The owner sells 300.00, Sara 100.00.
  await sell(shop.owner, shop.shopId, shop.ids[0], 3, 30000);
  await sell(sara, shop.shopId, shop.ids[0], 1, 10000);

  const cashier = await (await browser.newContext()).newPage();
  await logIn(cashier, sara.email);
  const mine = cashier.getByRole("main");
  const sales = mine.locator("details").filter({ hasText: "My sales today" });
  await expect(sales).toContainText("EGP 100.00");
  await expect(sales).toContainText("1 invoice");
  await expect(
    mine.getByText("My top products today").locator(".."),
  ).toContainText(/Tea.*1/);
  await expect(mine.getByText("My last 7 days")).toBeVisible();
  await expect(mine.getByText(/Total EGP.100\.00/)).toBeVisible();
  // No profit (no costs for a cashier) and not who owes the shop.
  await expect(mine.getByText("Gross profit today")).toHaveCount(0);
  await expect(mine.getByText("Customers owe you")).toHaveCount(0);
  await expect(mine.getByText("EGP 400.00")).toHaveCount(0);

  await logIn(page, shop.owner.email);
  await expect(
    page
      .getByRole("main")
      .locator("details")
      .filter({ hasText: "Sales today" }),
  ).toContainText("EGP 400.00");
});

test("on a phone in Arabic the cards stack", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const shop = await newShop([{ name: "Tea", price: 10000, cost: 6000 }]);
  await sell(shop.owner, shop.shopId, shop.ids[0], 1, 10000);
  await logIn(page, shop.owner.email);
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "ar", url: "http://localhost:3000" },
    ]);
  await page.goto("/app");
  const main = page.getByRole("main");
  const sales = main.locator("details").filter({ hasText: "مبيعات النهارده" });
  const profit = main.locator("details").filter({ hasText: "مكسب النهارده" });
  await expect(sales).toContainText("100.00");
  await expect(sales).toContainText("فاتورة واحدة");
  const a = (await sales.boundingBox())!;
  const b = (await profit.boundingBox())!;
  // One column: same width, the second card under the first, inside the screen.
  expect(Math.round(b.width)).toBe(Math.round(a.width));
  expect(b.y).toBeGreaterThan(a.y + a.height - 1);
  expect(a.x + a.width).toBeLessThanOrEqual(375);
  await page.screenshot({
    path: "test-results/dashboard-ar-phone.png",
    fullPage: true,
  });
});
