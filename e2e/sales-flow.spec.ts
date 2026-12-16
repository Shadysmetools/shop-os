import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  asAdmin,
  asUser,
  rowsOf,
  signUp,
  type TestUser,
} from "../src/test/local-supabase";

// T-SAL-8 (#34): the whole money flow in one test. Karim (cashier) sells on
// the real screens, Hoda (owner) approves his discount. After EVERY step the
// database must say the right thing about the stock, what is held for the
// order, what the customer owes and where each document is. The details of one
// step are in its own spec (sales, discounts, payments, returns).
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const BARCODE = "6221000000086";

/** 10 phone cases for 1,000.00 each, and a customer who owes nothing. */
async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Flow ${id}`;
  const add = async (table: string, row: object) => {
    const added = await asAdmin("POST", table, row);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    return rowsOf(added)[0];
  };
  const { user: hoda } = await signUp(
    `flow-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hoda Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user: karim } = await signUp(
    `flow-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await add("shop_members", {
    shop_id: shopId,
    user_id: karim!.id,
    role: "cashier",
  });
  const customer = await add("contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
  });
  const product = await add("products", {
    shop_id: shopId,
    name_en: "Phone case",
    name_ar: "جراب",
    barcode: BARCODE,
    sale_price: 100000,
    unit: "piece",
  });
  await add("stock_movements", {
    shop_id: shopId,
    product_id: product.id,
    qty: 10,
    type: "opening",
  });
  return {
    shopId,
    hoda: hoda!,
    karim: karim!,
    customer: customer.id as string,
    product: product.id as string,
  };
}
type Shop = Awaited<ReturnType<typeof makeShop>>;

/** Each person has their own browser, so both stay logged in. */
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

/** What the database says now. */
async function stateOf(shop: Shop) {
  const read = async (path: string) => {
    const res = await asAdmin("GET", path);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return rowsOf(res);
  };
  const sum = (rows: Record<string, unknown>[], column: string) =>
    rows.reduce((total, row) => total + Number(row[column]), 0);
  const stock = `product_id=eq.${shop.product}&select=qty`;
  const [movements, held, ledger, payments, documents, levels] =
    await Promise.all([
      read(`stock_movements?${stock}`),
      read(`stock_reservations?${stock}&released_at=is.null`),
      read(`contact_ledger?contact_id=eq.${shop.customer}&select=amount`),
      read(
        `payments?shop_id=eq.${shop.shopId}&select=direction,method,amount&order=seq`,
      ),
      read(
        `sales_documents?shop_id=eq.${shop.shopId}&select=number,status&order=created_at`,
      ),
      // What the app itself goes by when it sells.
      asUser(shop.karim, "POST", "rpc/stock_levels", {
        p_shop_id: shop.shopId,
        p_product_ids: [shop.product],
      }),
    ]);
  return {
    onHand: sum(movements, "qty"),
    reserved: sum(held, "qty"),
    available: Number(rowsOf(levels)[0]?.available),
    owes: sum(ledger, "amount"),
    payments: payments.map((p) => `${p.direction} ${p.method} ${p.amount}`),
    documents: Object.fromEntries(documents.map((d) => [d.number, d.status])),
  };
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const title = (page: Page) => page.getByRole("heading", { level: 1 });

test("the whole sales flow: quotation, approval, order, invoice, payment, return", async ({
  browser,
}) => {
  // The ticket's limit: longer than 2 minutes is a failure.
  test.setTimeout(120_000);
  const shop = await makeShop();
  const karim = await logIn(browser, shop.karim);
  const hoda = await logIn(browser, shop.hoda);
  const payment = karim.getByRole("region", { name: "Payment" });
  // Not by its text alone: "Paid" is also the label of an amount.
  const paid = (status: string) =>
    expect(payment.locator("span").first()).toHaveText(status);

  await test.step("a quotation promises nothing yet", async () => {
    await karim.goto("/app/sales/new");
    await karim.getByLabel("Find a customer by name or phone").fill("mahm");
    await karim.getByRole("button", { name: /Ustaz Mahmoud/ }).click();
    const products = karim.getByRole("searchbox", { name: /Find a product/ });
    await products.fill(BARCODE);
    await products.press("Enter");
    await karim.getByLabel("Quantity of Phone case").fill("4");
    await karim.getByLabel("Discount on Phone case").fill("25");
    await button(karim, "Save quotation").click();
    await expect(title(karim)).toHaveText(/Q-0001\s*Draft/);
    expect(await stateOf(shop)).toEqual({
      onHand: 10,
      reserved: 0,
      available: 10,
      owes: 0,
      payments: [],
      documents: { "Q-0001": "draft" },
    });
  });

  await test.step("25% off: the order waits for the owner and holds nothing", async () => {
    await button(karim, "Ask the owner").click();
    await expect(title(karim)).toHaveText(/SO-0001\s*Waiting for approval/);
    await expect(button(karim, "Create invoice")).toHaveCount(0);
    expect(await stateOf(shop)).toEqual({
      onHand: 10,
      reserved: 0,
      available: 10,
      owes: 0,
      payments: [],
      documents: { "Q-0001": "converted", "SO-0001": "pending" },
    });
  });

  await test.step("the owner approves: the order holds 4", async () => {
    await hoda.goto("/app/approvals");
    await expect(
      hoda.getByRole("listitem").filter({ hasText: "SO-0001" }),
    ).toContainText("Karim Nabil");
    await button(hoda, "Approve").click();
    await expect(hoda.getByText("Nothing is waiting for you.")).toBeVisible();
    await karim.reload();
    await expect(title(karim)).toHaveText(/SO-0001\s*Confirmed/);
    expect(await stateOf(shop)).toEqual({
      onHand: 10,
      reserved: 4,
      available: 6,
      owes: 0,
      payments: [],
      documents: { "Q-0001": "converted", "SO-0001": "confirmed" },
    });
    // 10 on the shelf, but nobody can buy 7 of them now.
    const sold = await asUser(shop.karim, "POST", "rpc/quick_sale", {
      p_shop_id: shop.shopId,
      p_id: crypto.randomUUID(),
      p_lines: [{ product_id: shop.product, qty: 7 }],
      p_total: 700000,
    });
    expect(sold.status).toBe(400);
    expect(sold.body).toMatchObject({ message: "sale_not_enough_stock" });
  });

  const invoiced = {
    "Q-0001": "converted",
    "SO-0001": "invoiced",
    "INV-0001": "posted",
  };

  await test.step("the invoice: 4 go out, and the customer owes 3,000", async () => {
    await button(karim, "Create invoice").click();
    await expect(title(karim)).toHaveText(/INV-0001\s*Posted/);
    await paid("Not paid");
    expect(await stateOf(shop)).toEqual({
      onHand: 6,
      reserved: 0,
      available: 6,
      owes: 300000,
      payments: [],
      documents: invoiced,
    });
  });

  await test.step("1,000 in cash: partly paid", async () => {
    await payment.getByLabel("Cash received").fill("1000");
    await button(karim, "Take payment").click();
    await paid("Partly paid");
    expect(await stateOf(shop)).toEqual({
      onHand: 6,
      reserved: 0,
      available: 6,
      owes: 200000,
      payments: ["in cash 100000"],
      documents: invoiced,
    });
  });

  const returnOne = async (reason: string) => {
    await karim.getByRole("link", { name: "Return items" }).click();
    await karim.getByLabel("How many Phone case came back?").fill("1");
    await button(karim, reason).click();
  };

  await test.step("one comes back: its 750 comes off what they owe", async () => {
    await returnOne("Wrong item");
    await button(karim, "Save return").click();
    await expect(karim.getByRole("region", { name: "Returns" })).toContainText(
      "Wrong item",
    );
    await paid("Partly paid");
    expect(await stateOf(shop)).toEqual({
      onHand: 7,
      reserved: 0,
      available: 7,
      owes: 125000,
      payments: ["in cash 100000"],
      documents: invoiced,
    });
  });

  await test.step("the rest by card: paid", async () => {
    await button(karim, "Card").click();
    await button(karim, "Take payment").click();
    await paid("Paid");
    expect(await stateOf(shop)).toEqual({
      onHand: 7,
      reserved: 0,
      available: 7,
      owes: 0,
      payments: ["in cash 100000", "in card 125000"],
      documents: invoiced,
    });
  });

  await test.step("another one comes back: 750 in cash goes out", async () => {
    await returnOne("Faulty");
    await button(karim, "Cash").click();
    await button(karim, "Save return").click();
    await expect(karim.getByRole("region", { name: "Returns" })).toContainText(
      "Faulty",
    );
    await paid("Paid");
    await expect(payment).toContainText("Cash, given back");
    expect(await stateOf(shop)).toEqual({
      onHand: 8,
      reserved: 0,
      available: 8,
      owes: 0,
      payments: ["in cash 100000", "in card 125000", "out cash 75000"],
      documents: invoiced,
    });
  });
});
