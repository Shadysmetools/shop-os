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
      cost_price: 3000, // 30.00: a cashier must never get it
      sale_price: 5000,
    }),
  );

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);
  await page.goto("/app/products");
  await page.getByRole("link", { name: "USB-C cable 1m" }).click();
  const onHand = page.getByRole("region", { name: "On hand" });
  await expect(onHand).toContainText("0");
  await expect(page.getByText("No stock changes yet.")).toBeVisible();

  const reason = page.getByLabel("Reason");
  const qty = page.getByLabel("Quantity");
  const save = page.getByRole("button", { name: "Save" });

  // Opening +20 → on hand 20.
  await reason.selectOption("opening");
  await qty.fill("20");
  await save.click();
  await expect(page.getByRole("status")).toHaveText("Stock updated.");
  await expect(onHand).toContainText("20");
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
  await expect(onHand).toContainText("17");
  const history = page.getByRole("table", { name: "Stock history" });
  const latest = history.getByRole("row").nth(1);
  await expect(latest).toContainText("-3");
  await expect(latest).toContainText("Damaged");
  await expect(latest).toContainText("Box fell off the shelf");
  await expect(latest).toContainText(`Ahmed Stock · ${owner.user!.email}`);
  await expect(history.getByRole("row").nth(2)).toContainText("+20");
  await expect(history.getByRole("row").nth(2)).toContainText("Opening stock");

  // Never below zero: nothing changes, what was typed stays.
  await reason.selectOption("lost");
  await qty.fill("50");
  await save.click();
  await expect(page.getByText("Stock cannot go below zero")).toBeVisible();
  await expect(qty).toHaveValue("50");
  await expect(onHand).toContainText("17");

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
    cashierPage.getByRole("region", { name: "المخزون الحالي" }),
  ).toContainText("17");
  await expect(
    cashierPage.getByRole("table", { name: "حركة المخزون" }).getByRole("row"),
  ).toHaveCount(3); // header + 2 movements
  await expect(
    cashierPage.getByRole("heading", { name: "تعديل المخزون" }),
  ).toHaveCount(0);
  await expect(
    cashierPage.getByRole("link", { name: "تعديل المنتج" }),
  ).toHaveCount(0);
  // The product page carries no cost price, not even hidden in its data.
  expect(await cashierPage.content()).not.toContain("30.00");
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
