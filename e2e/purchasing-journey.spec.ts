import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  asAdmin,
  asUser,
  rowsOf,
  signUp,
  type TestUser,
} from "../src/test/local-supabase";

// T-PUR-5 (#39): purchasing from start to end, on the screens. Hoda (owner)
// orders from Nile Cosmetics, receives part, then the rest, then pays. After
// each step: what is on hand, what each piece costs and what we owe Nile.
// Karim (cashier) can't receive or change a cost. Needs local Supabase
// (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

/** One supplier and two products (the hint). */
async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Journey ${id}`;
  const add = async (table: string, row: object) => {
    const added = await asAdmin("POST", table, row);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    return rowsOf(added)[0].id as string;
  };
  const { user: hoda } = await signUp(
    `journey-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hoda Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user: karim } = await signUp(
    `journey-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await add("shop_members", {
    shop_id: shopId,
    user_id: karim!.id,
    role: "cashier",
  });
  const nile = await add("contacts", {
    shop_id: shopId,
    type: "supplier",
    name: "Nile Cosmetics",
    phone: "+201001110001",
  });
  // Face cream: 10 on hand at 20.00. Hair oil: none yet, last cost 12.00.
  const product = async (name_en: string, cost: number, onHand: number) => {
    const productId = await add("products", {
      shop_id: shopId,
      name_en,
      unit: "piece",
      sale_price: 5000,
    });
    await asAdmin("PATCH", `product_costs?product_id=eq.${productId}`, {
      cost_price: cost,
    });
    if (onHand)
      await add("stock_movements", {
        shop_id: shopId,
        product_id: productId,
        qty: onHand,
        type: "opening",
      });
    return productId;
  };
  const cream = await product("Face cream", 2000, 10);
  const oil = await product("Hair oil", 1200, 0);
  return { shopId, hoda: hoda!, karim: karim!, nile, cream, oil };
}

async function logIn(browser: Browser, { email }: TestUser) {
  const context = await browser.newContext();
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
const title = (page: Page) => page.getByRole("heading", { level: 1 });

type Shop = Awaited<ReturnType<typeof makeShop>>;
type Product = { onHand: number; cost: string };

/** What the owner sees on the screens: stock, cost and what we owe Nile. */
async function expectState(
  page: Page,
  shop: Shop,
  want: { cream: Product; oil: Product; owed: string | null },
) {
  for (const [productId, { onHand, cost }] of [
    [shop.cream, want.cream],
    [shop.oil, want.oil],
  ] as const) {
    await page.goto(`/app/products/${productId}`);
    // The whole number, so "0" can't pass for "10".
    await expect(
      page.getByRole("region", { name: "On hand" }).locator("p").first(),
    ).toHaveText(new RegExp(`^${onHand}\\s`));
    await page.goto(`/app/products/${productId}/edit`);
    await expect(page.getByLabel("Cost price")).toHaveValue(cost);
  }
  await page.goto(`/app/contacts/${shop.nile}`);
  const balance = page.getByRole("region", { name: "Balance" });
  await expect(balance).toContainText(
    want.owed === null
      ? "Nothing owed"
      : new RegExp(`You owe them\\s*EGP\\s${want.owed.replace(".", "\\.")}`),
  );
}

test("order, receive part, receive the rest, pay: stock, cost and balance after each step", async ({
  browser,
}) => {
  // About 25 pages: more than the 30 s default on a busy machine (as in
  // sales-flow.spec.ts).
  test.setTimeout(90_000);
  const shop = await makeShop();
  const page = await logIn(browser, shop.hoda);
  await expectState(page, shop, {
    cream: { onHand: 10, cost: "20.00" },
    oil: { onHand: 0, cost: "12.00" },
    owed: null,
  });

  // 1. The order: 20 creams at 26.00 and 10 oils at 15.00 = 670.00.
  await page.goto("/app/purchases/new");
  await page.getByLabel("Find a supplier by name or phone").fill("nile");
  await page.getByRole("button", { name: /Nile Cosmetics/ }).click();
  for (const [name, qty, cost] of [
    ["Face cream", "20", "26.00"],
    ["Hair oil", "10", "15.00"],
  ]) {
    await page.getByLabel(/Find a product/).fill(name.slice(0, 5));
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await page.getByLabel(`Quantity of ${name}`).fill(qty);
    await page.getByLabel(`Cost of ${name}`).fill(cost);
  }
  await button(page, "Save").click();
  await expect(title(page)).toHaveText(/PO-0001\s*Draft/);
  await expect(page.getByText(/^EGP\s670\.00$/).last()).toBeVisible();
  const order = new URL(page.url()).pathname;
  await button(page, "Mark sent").click();
  await expect(title(page)).toHaveText(/PO-0001\s*Sent/);
  // Ordering changes nothing yet.
  await expectState(page, shop, {
    cream: { onHand: 10, cost: "20.00" },
    oil: { onHand: 0, cost: "12.00" },
    owed: null,
  });

  // 2. Part arrives: 10 creams and 4 oils.
  // Cream: (10 × 20.00 + 10 × 26.00) / 20 = 23.00. Oil: none before, 15.00.
  // Bill: 10 × 26.00 + 4 × 15.00 = 320.00.
  await page.goto(order);
  await page.getByRole("link", { name: "Receive goods" }).click();
  await page.getByLabel("Receiving now of Face cream").fill("10");
  await page.getByLabel("Receiving now of Hair oil").fill("4");
  await button(page, "Save delivery").click();
  await expect(title(page)).toHaveText(/PO-0001\s*Partly received/);
  await expectState(page, shop, {
    cream: { onHand: 20, cost: "23.00" },
    oil: { onHand: 4, cost: "15.00" },
    owed: "320.00",
  });

  // 3. The rest: 10 creams and 6 oils (the boxes start with the rest).
  // Cream: (20 × 23.00 + 10 × 26.00) / 30 = 24.00. Bill: 260 + 90 = 350.00.
  await page.goto(order);
  await page.getByRole("link", { name: "Receive goods" }).click();
  await expect(page.getByLabel("Receiving now of Face cream")).toHaveValue(
    "10",
  );
  await expect(page.getByLabel("Receiving now of Hair oil")).toHaveValue("6");
  await button(page, "Save delivery").click();
  await expect(title(page)).toHaveText(/PO-0001\s*Received/);
  await expect(page.getByRole("link", { name: "Receive goods" })).toHaveCount(
    0,
  );
  await expectState(page, shop, {
    cream: { onHand: 30, cost: "24.00" },
    oil: { onHand: 10, cost: "15.00" },
    owed: "670.00",
  });
  // One bill per delivery, each with its order.
  await page.getByRole("link", { name: "Bills" }).click();
  const bills = page.getByRole("list", { name: "Bills" }).getByRole("listitem");
  await expect(bills).toHaveCount(2);
  await expect(bills.nth(0)).toContainText(/BILL-0002.*EGP\s350\.00/);
  await expect(bills.nth(1)).toContainText(/BILL-0001.*EGP\s320\.00/);
  for (const bill of [bills.nth(0), bills.nth(1)])
    await expect(bill.getByRole("link", { name: "PO-0001" })).toHaveAttribute(
      "href",
      order,
    );

  // 4. Pay 500.00 by bank transfer: 170.00 left. Stock and cost stay.
  await page.getByRole("link", { name: "Pay supplier" }).click();
  await page.getByLabel("Amount").fill("500");
  await page.getByLabel("Bank transfer").check({ force: true });
  await button(page, "Save payment").click();
  await expect(page.getByRole("region", { name: "Balance" })).toContainText(
    /You owe them\s*EGP\s170\.00/,
  );
  await expectState(page, shop, {
    cream: { onHand: 30, cost: "24.00" },
    oil: { onHand: 10, cost: "15.00" },
    owed: "170.00",
  });
  await page.goto("/app/contacts?type=owed");
  await expect(page.getByRole("main").getByRole("listitem")).toContainText(
    /Nile Cosmetics.*EGP\s170\.00/,
  );
});

test("a cashier can't receive goods or change a cost", async ({ browser }) => {
  const shop = await makeShop();
  const po = crypto.randomUUID();
  const lines = [{ product_id: shop.cream, qty: 5, unit_cost: 3000 }];
  for (const [fn, args] of [
    [
      "save_purchase_order",
      {
        p_id: po,
        p_supplier_id: shop.nile,
        p_expected_date: null,
        p_lines: lines,
      },
    ],
    ["mark_purchase_order_sent", { p_id: po }],
  ] as const) {
    const res = await asUser(shop.hoda, "POST", `rpc/${fn}`, {
      p_shop_id: shop.shopId,
      ...args,
    });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  }
  const stockAndCost = async () => ({
    onHand: Number(
      (
        await asUser(shop.hoda, "POST", "rpc/stock_on_hand", {
          p_product_id: shop.cream,
        })
      ).body,
    ),
    cost: rowsOf(
      await asAdmin(
        "GET",
        `product_costs?product_id=eq.${shop.cream}&select=cost_price`,
      ),
    )[0].cost_price,
  });
  const before = await stockAndCost();
  expect(before).toEqual({ onHand: 10, cost: 2000 });

  const page = await logIn(browser, shop.karim);
  // The screens: no receiving, no cost box.
  // Purchase orders are cost prices, so a cashier sees none (T-PUR-1, T-INV-8).
  // The ticket says a cashier can view them: Shady decides; until then, this.
  await page.goto("/app/purchases");
  await expect(title(page)).toHaveText("Not allowed");
  await page.goto(`/app/purchases/${po}/receive`);
  await expect(title(page)).toHaveText("Not allowed");
  await expect(page.getByLabel(/Receiving now/)).toHaveCount(0);
  await page.goto(`/app/products/${shop.cream}/edit`);
  await expect(title(page)).toHaveText("Not allowed");
  await expect(page.getByLabel("Cost price")).toHaveCount(0);

  // Around the screens, straight to the database: refused too.
  const received = await asUser(
    shop.karim,
    "POST",
    "rpc/receive_purchase_order",
    {
      p_shop_id: shop.shopId,
      p_id: crypto.randomUUID(),
      p_po_id: po,
      p_lines: lines,
    },
  );
  // The order is hidden from a cashier, so it doesn't exist for them.
  expect({ status: received.status, body: received.body }).toMatchObject({
    status: 404,
    body: { message: "purchase_not_found" },
  });
  const costChanged = await asUser(
    shop.karim,
    "PATCH",
    `product_costs?product_id=eq.${shop.cream}`,
    { cost_price: 1 },
  );
  // RLS hides the row: nothing is changed, and that is not an error.
  expect({ status: costChanged.status, body: costChanged.body }).toEqual({
    status: 200,
    body: [],
  });
  expect(await stockAndCost()).toEqual(before);
});
