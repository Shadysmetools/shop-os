import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-4 (#18): a stock change opens a low-stock alert, the Low stock page
// lists it and the menu shows a badge; a restock or a lower min stock closes
// it. Cashiers don't get the page. Needs local Supabase.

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

test("a sale-like change lists the product as low with a badge; a restock clears it", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Alerts Shop ${id}`;
  const owner = await signUp(
    `alerts-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Alerts" },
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
      name_en: "Charger 20W",
      name_ar: "شاحن ٢٠ وات",
      min_stock: 5,
    }),
  );
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: product.id,
    type: "opening",
    qty: 6,
  });

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);
  const menu = page.getByRole("navigation", { name: "Main menu" });

  // 6 on hand, min 5: not low. No badge, an empty page.
  await expect(menu.getByRole("link", { name: "Low stock" })).toBeVisible();
  await page.goto("/app/low-stock");
  await expect(page.getByText("Nothing is low")).toBeVisible();

  // Damaged 2 → 4 on hand: low. The badge says 1, the list shows it.
  await page.goto(`/app/products/${product.id}`);
  await page.getByRole("radio", { name: "Remove", exact: true }).check();
  await page.getByRole("radio", { name: "Damaged", exact: true }).check();
  await page.getByLabel("Quantity").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Stock updated.");
  const badge = menu.getByRole("link", { name: "Low stock: 1 product" });
  await expect(badge).toBeVisible();
  await badge.click();
  await expect(page).toHaveURL(/\/app\/low-stock$/);
  const rows = page.getByRole("table", { name: "Low stock" }).getByRole("row");
  await expect(rows).toHaveCount(2); // header + 1
  await expect(rows.nth(1)).toContainText("Charger 20W");
  const cells = rows.nth(1).getByRole("cell");
  await expect(cells.nth(1)).toHaveText(/^4\sPiece$/); // on hand
  await expect(cells.nth(2)).toHaveText("5"); // minimum

  // Arabic: the same row, right to left, the Arabic name.
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "ar", url: "http://localhost:3000" },
    ]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: "قرّب يخلص" })).toBeVisible();
  await expect(page.getByRole("link", { name: "شاحن ٢٠ وات" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "قرّب يخلص: منتج واحد" }),
  ).toBeVisible();

  // A cashier: no menu item, and the page says Not allowed.
  const cashier = await signUp(
    `alerts-cashier-${id}@example.com`,
    {},
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const cashierPage = await (await browser.newContext()).newPage();
  await logIn(cashierPage, cashier.user!.email);
  await expect(
    cashierPage.getByRole("link", { name: /Low stock/ }),
  ).toHaveCount(0);
  await cashierPage.goto("/app/low-stock");
  await expect(cashierPage.getByText("Not allowed")).toBeVisible();
  await expect(cashierPage.getByText("Charger 20W")).toHaveCount(0);

  // Back in English: a stock count adds 10 → 14, above min. Gone.
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  await page.reload();
  await page.getByRole("link", { name: "Charger 20W" }).click();
  await page.getByRole("radio", { name: "Add", exact: true }).check();
  await page.getByRole("radio", { name: "Stock count", exact: true }).check();
  await page.getByLabel("Quantity").fill("10");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Stock updated.");
  await expect(menu.getByRole("link", { name: "Low stock" })).toBeVisible();
  await expect(menu.getByRole("link", { name: /product/ })).toHaveCount(0);
  await page.goto("/app/low-stock");
  await expect(page.getByText("Nothing is low")).toBeVisible();

  // Min stock raised to 20 on the product form: low again (14 ≤ 20).
  await page.goto(`/app/products/${product.id}/edit`);
  await page.getByLabel("Minimum stock").fill("20");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  await expect(
    menu.getByRole("link", { name: "Low stock: 1 product" }),
  ).toBeVisible();
});
