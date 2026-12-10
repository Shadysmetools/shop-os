import { devices, expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-3 (#17): opening stock, adjustments with a reason, the history, and
// what a cashier sees, on a phone-size screen. Needs local Supabase.

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
  devices["Pixel 5"];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

const password = "a-good-password-1";

async function logIn(page: Page, email: string, locale = "en") {
  const setLocale = (value: string) =>
    page
      .context()
      .addCookies([
        { name: "NEXT_LOCALE", value, url: "http://localhost:3000" },
      ]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await setLocale(locale);
}

test("owner adds opening stock, adjusts with a reason, and a cashier only reads", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Stock Shop ${id}`;
  const owner = await signUp(
    `stock-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Stock" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;
  const [product] = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "USB-C cable 1m",
      // An unusual number, easy to spot anywhere in the page: a cashier must
      // never get it, as 31337 (the raw piastres) or 313.37.
      sale_price: 5000,
    }),
  );
  // The cost lives in its own table (T-INV-8), hidden from cashiers.
  await asAdmin("PATCH", `product_costs?product_id=eq.${product.id}`, {
    cost_price: 31337,
  });

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);
  await page.goto("/app/products");
  await page.getByRole("link", { name: "USB-C cable 1m" }).click();
  // The whole number, so "20" can't pass for "120".
  const onHand = page.getByRole("region", { name: "On hand" }).locator("p");
  await expect(onHand).toHaveText(/^0\sPiece$/);
  await expect(page.getByText("No stock changes yet.")).toBeVisible();

  const reason = page.getByLabel("Reason");
  const qty = page.getByLabel("Quantity");
  const save = page.getByRole("button", { name: "Save" });

  // Opening +20 → on hand 20.
  await reason.selectOption("opening");
  await qty.fill("20");
  await save.click();
  await expect(page.getByRole("status")).toHaveText("Stock updated.");
  await expect(onHand).toHaveText(/^20\sPiece$/);
  // Opening is only offered once; the form is empty again.
  await expect(reason.locator('option[value="opening"]')).toHaveCount(0);
  await expect(qty).toHaveValue("");

  // No reason: refused, and the focus goes to the reason.
  await qty.fill("3");
  await save.click();
  // (The empty option says the same, so look at the error itself.)
  await expect(page.locator("#reason-error")).toHaveText("Choose a reason");
  await expect(reason).toBeFocused();

  // A stock count asks "add or remove".
  await reason.selectOption("count");
  await save.click();
  await expect(page.getByText("Choose add or remove")).toBeVisible();

  // Damaged 3 → 17, with the note, the reason and who did it.
  await reason.selectOption("damaged");
  await qty.fill("3");
  await page.getByLabel("Note (optional)").fill("Box fell off the shelf");
  await save.click();
  await expect(onHand).toHaveText(/^17\sPiece$/);
  // On a phone each change is a card (T-UX-3).
  const history = page.getByRole("list", { name: "Stock history" });
  const latest = history.getByRole("listitem").nth(0);
  await expect(latest).toContainText("-3");
  await expect(latest).toContainText("Damaged");
  await expect(latest).toContainText("Box fell off the shelf");
  await expect(latest).toContainText("Ahmed Stock");
  // The real email is its own element: a name typed to look like
  // "Mona · owner@shop.com" can't pass for it.
  await expect(
    latest.getByText(owner.user!.email, { exact: true }).first(),
  ).toBeVisible();
  await expect(history.getByRole("listitem").nth(1)).toContainText("+20");
  await expect(history.getByRole("listitem").nth(1)).toContainText(
    "Opening stock",
  );

  // Never below zero: nothing changes, what was typed stays.
  await reason.selectOption("lost");
  await qty.fill("50");
  await save.click();
  await expect(page.getByText("Stock cannot go below zero")).toBeVisible();
  await expect(qty).toHaveValue("50");
  await expect(onHand).toHaveText(/^17\sPiece$/);

  // Sales, purchases and returns come in later tickets; their rows (made
  // here as the database admin) already show with a label, time and who.
  const moves = await asAdmin(
    "POST",
    "stock_movements",
    [
      { type: "sale", qty: -1 },
      { type: "purchase", qty: 5 },
      { type: "returned", qty: 1 },
    ].map((m) => ({
      ...m,
      shop_id: shopId,
      product_id: product.id,
      created_by: owner.user!.id,
    })),
  );
  expect(moves.status, JSON.stringify(moves.body)).toBe(201);

  // A cashier sees on hand and the history, but can't adjust or edit.
  const cashier = await signUp(`stock-cashier-${id}@example.com`, {}, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const cashierPage = await (await browser.newContext()).newPage();
  await logIn(cashierPage, cashier.user!.email, "ar");
  await cashierPage.goto(`/app/products/${product.id}`);
  await expect(
    cashierPage.getByRole("region", { name: "الموجود دلوقتي" }).locator("p"),
  ).toHaveText(/^22\sقطعة$/); // 17 - 1 + 5 + 1
  const rows = cashierPage
    .getByRole("list", { name: "سجل الحركة" })
    .getByRole("listitem");
  await expect(rows).toHaveCount(5);
  for (const label of ["بيع", "شراء", "مرتجع", "تالف", "بضاعة أول المدة"])
    await expect(rows.filter({ hasText: label })).toHaveCount(1);
  for (const row of await rows.all()) {
    await expect(row).toContainText(/\d{1,2}:\d{2}/); // the time
    // Who: a cashier sees the first name only, never an email (T-UX-3).
    await expect(row).toContainText("Ahmed");
    await expect(row).not.toContainText("Stock");
  }
  expect(await cashierPage.content()).not.toContain(owner.user!.email);
  await expect(
    cashierPage.getByRole("heading", { name: "زوّد أو انقص الكمية" }),
  ).toHaveCount(0);
  await expect(
    cashierPage.getByRole("link", { name: "تعديل المنتج" }),
  ).toHaveCount(0);
  // The product page carries no cost price, not even hidden in its data.
  const html = await cashierPage.content();
  for (const cost of ["31337", "313.37"])
    expect(html, cost).not.toContain(cost);
});

test("another shop's product, or a made-up id, is not found", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const owner = await signUp(
    `stock-other-${id}@example.com`,
    { shop_name: `Stock Other ${id}` },
    password,
  );
  // A product of the seed's demo shop (Ahmed Mobile), not this owner's.
  const [foreign] = rowsOf(
    await asAdmin("GET", "products?select=id&sku=eq.CHG-20W"),
  );
  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);
  for (const path of [`/app/products/${foreign.id}`, "/app/products/nope"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});
