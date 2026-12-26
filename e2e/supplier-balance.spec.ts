import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  asAdmin,
  asUser,
  rowsOf,
  signUp,
  type TestUser,
} from "../src/test/local-supabase";

// T-PUR-4: what the shop owes its suppliers. Hoda (owner) receives goods,
// sees the debt and pays a part of it; Karim (cashier) can't pay. Needs
// local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Owe ${id}`;
  const add = async (table: string, row: object) => {
    const added = await asAdmin("POST", table, row);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    return rowsOf(added)[0].id as string;
  };
  const { user: hoda } = await signUp(
    `owe-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hoda Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user: karim } = await signUp(
    `owe-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await add("shop_members", {
    shop_id: shopId,
    user_id: karim!.id,
    role: "cashier",
  });
  const supplier = (supplierName: string, n: number) =>
    add("contacts", {
      shop_id: shopId,
      type: "supplier",
      name: supplierName,
      phone: `+20100111000${n}`,
    });
  const nile = await supplier("Nile Cosmetics", 1);
  const delta = await supplier("Delta Boxes", 2);
  await supplier("Paid Supplier", 3);
  const cream = await add("products", {
    shop_id: shopId,
    name_en: "Face cream",
    unit: "piece",
  });
  /** A delivery of `qty` creams at 100.00: we owe them for it. */
  async function deliver(supplierId: string, qty: number) {
    const po = crypto.randomUUID();
    const p_lines = [{ product_id: cream, qty, unit_cost: 10000 }];
    for (const [fn, args] of [
      [
        "save_purchase_order",
        { p_id: po, p_supplier_id: supplierId, p_expected_date: null, p_lines },
      ],
      ["mark_purchase_order_sent", { p_id: po }],
      [
        "receive_purchase_order",
        { p_id: crypto.randomUUID(), p_po_id: po, p_lines },
      ],
    ] as const) {
      const res = await asUser(hoda!, "POST", `rpc/${fn}`, {
        p_shop_id: shopId,
        ...args,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(204);
    }
  }
  return { shopId, hoda: hoda!, karim: karim!, nile, delta, deliver };
}

async function logIn(browser: Browser, { email }: TestUser, phone = false) {
  const context = await browser.newContext(
    phone ? { viewport: { width: 390, height: 844 } } : {},
  );
  const setLocale = (value: string) =>
    context.addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await setLocale("en");
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  if (phone) await setLocale("ar");
  return page;
}

const balance = (page: Page) => page.getByRole("region", { name: "Balance" });
const save = (page: Page) => page.getByRole("button", { name: "Save payment" });

test("the owner sees who they owe, biggest first, and pays a part", async ({
  browser,
}) => {
  const shop = await makeShop();
  await shop.deliver(shop.delta, 5);
  await shop.deliver(shop.nile, 30);
  const page = await logIn(browser, shop.hoda);

  await page.goto("/app/contacts");
  await page.getByRole("link", { name: "Suppliers I owe" }).click();
  await expect(page).toHaveURL(/type=owed$/);
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(
    /Nile Cosmetics.*You owe\s*EGP\s3,000\.00/,
  );
  await expect(rows.nth(1)).toContainText(/Delta Boxes.*EGP\s500\.00/);

  // The bill, with the order it came from.
  await rows.nth(0).getByRole("link").click();
  await expect(balance(page)).toContainText(/You owe them\s*EGP\s3,000\.00/);
  await page.getByRole("link", { name: "Bills" }).click();
  const bill = page.getByRole("list", { name: "Bills" }).getByRole("listitem");
  await expect(bill).toHaveCount(1);
  await expect(bill).toContainText("BILL-0002");
  await expect(bill).toContainText(/EGP\s3,000\.00/);
  await expect(bill.getByRole("link", { name: "PO-0002" })).toBeVisible();

  await page.getByRole("link", { name: "Pay supplier" }).click();
  await expect(page.getByText(/You owe them\s*EGP\s3,000\.00/)).toBeVisible();
  const amount = page.getByLabel("Amount");
  await save(page).click();
  await expect(page.getByText("Enter an amount like 500")).toBeVisible();
  await expect(amount).toBeFocused();
  await amount.fill("3000.01");
  await save(page).click();
  await expect(page.getByText("This is more than you owe them")).toBeVisible();

  await amount.fill("1000");
  await page.getByLabel("Bank transfer").check({ force: true });
  await page.getByLabel("Note").fill("Transfer 77");
  await save(page).click();
  await expect(balance(page)).toContainText(/You owe them\s*EGP\s2,000\.00/);

  await page.getByRole("link", { name: "Payments" }).click();
  const payment = page
    .getByRole("list", { name: "Payments" })
    .getByRole("listitem");
  await expect(payment).toHaveCount(1);
  for (const text of [/EGP\s1,000\.00/, "Bank transfer", "Transfer 77", "Hoda"])
    await expect(payment).toContainText(text);
  await page.getByRole("link", { name: "Statement" }).click();
  const lines = page
    .getByRole("list", { name: "Statement" })
    .getByRole("listitem");
  await expect(lines.nth(0)).toContainText("Payment to supplier");
  await expect(lines.nth(1)).toContainText("Supplier bill");

  // All of it: nothing left to pay, and off the list.
  await page.getByRole("link", { name: "Pay supplier" }).click();
  await page.getByLabel("Amount").fill("2000");
  await save(page).click();
  await expect(balance(page)).toContainText("Nothing owed");
  await expect(page.getByRole("link", { name: "Pay supplier" })).toHaveCount(0);
  await page.goto(`/app/contacts/${shop.nile}/pay`);
  await expect(page.getByText("You don't owe them anything.")).toBeVisible();
  await page.goto("/app/contacts?type=owed");
  await expect(rows).toHaveCount(1);
  await page.getByRole("searchbox").fill("nile");
  await expect(
    page.getByText("You don't owe a supplier with this name or number."),
  ).toBeVisible();
});

test("a lost answer: saving again pays once; changed, it says so", async ({
  browser,
}) => {
  const shop = await makeShop();
  await shop.deliver(shop.nile, 30);
  const page = await logIn(browser, shop.hoda);
  await page.goto(`/app/contacts/${shop.nile}/pay`);
  await page.getByLabel("Amount").fill("1000");
  // The server saves it, but the answer never arrives.
  let lost = false;
  await page.route("**/pay", async (route) => {
    if (route.request().method() !== "POST" || lost) return route.continue();
    lost = true;
    await route.fetch({ maxRedirects: 0 });
    await route.abort();
  });
  await save(page).click();
  await expect(page.getByText(/It won't be saved twice/)).toBeVisible();
  await page.getByLabel("Amount").fill("900");
  await save(page).click();
  await expect(page.getByText(/first try was already saved/)).toBeVisible();
  await page.getByLabel("Amount").fill("1000");
  await save(page).click();
  await expect(balance(page)).toContainText(/You owe them\s*EGP\s2,000\.00/);
});

test("a cashier can't pay a supplier or see the bills", async ({ browser }) => {
  const shop = await makeShop();
  await shop.deliver(shop.nile, 30);
  const page = await logIn(browser, shop.karim);
  await page.goto(`/app/contacts/${shop.nile}?tab=bills`);
  await expect(balance(page)).toContainText(/EGP\s3,000\.00/);
  for (const name of ["Pay supplier", "Bills", "Payments"])
    await expect(page.getByRole("link", { name })).toHaveCount(0);
  await expect(page.getByText("BILL-0001")).toHaveCount(0);
  await page.goto(`/app/contacts/${shop.nile}/pay`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Not allowed",
  );
  await page.goto("/app/contacts?type=owed"); // all contacts instead
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Suppliers I owe" })).toHaveCount(
    0,
  );

  // Nor hide the debt by making them a customer.
  await page.goto(`/app/contacts/${shop.nile}/edit`);
  await page.getByLabel("Type").selectOption("customer");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/so they stay a supplier/)).toBeVisible();
});

test("Enter pays nothing; a debt that changed meanwhile is shown", async ({
  browser,
}) => {
  const shop = await makeShop();
  await shop.deliver(shop.nile, 30);
  const page = await logIn(browser, shop.hoda);
  await page.goto(`/app/contacts/${shop.nile}/pay`);
  const amount = page.getByLabel("Amount");
  await amount.fill("1000");
  // A scanner sends Enter: it must not take money.
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/pay")) sent++;
  });
  await amount.press("Enter");
  await page.waitForTimeout(500); // time to send, if it did
  expect(sent).toBe(0);

  // Someone else pays 2,500 first: 500 left.
  const paid = await asUser(shop.hoda, "POST", "rpc/pay_supplier", {
    p_shop_id: shop.shopId,
    p_id: crypto.randomUUID(),
    p_supplier_id: shop.nile,
    p_method: "cash",
    p_amount: 250000,
    p_note: null,
  });
  expect(paid.status, JSON.stringify(paid.body)).toBe(204);
  await save(page).click();
  await expect(page.getByText("This is more than you owe them")).toBeVisible();
  await expect(page.getByText(/You owe them\s*EGP\s500\.00/)).toBeVisible();
  await expect(amount).toHaveValue("1000");
});

test("on a phone in Arabic: the owner pays, nothing is cut off", async ({
  browser,
}) => {
  const shop = await makeShop();
  await shop.deliver(shop.nile, 30);
  const page = await logIn(browser, shop.hoda, true);
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
  await page.goto("/app/contacts?type=owed");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(1);
  expect(await fits()).toBe(true);
  await page.goto(`/app/contacts/${shop.nile}?tab=bills`);
  await expect(page.getByRole("list", { name: "الفواتير" })).toBeVisible();
  expect(await fits()).toBe(true);
  await page.getByRole("link", { name: "ادفع للمورد" }).click();
  await page.getByLabel("المبلغ").fill("١٠٠٠");
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "سجّل الدفعة" }).click();
  await expect(
    page.getByRole("region", { name: "الحساب", exact: true }),
  ).toContainText("2,000.00");
});
