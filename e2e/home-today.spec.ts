import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-UX-2 (#111): the home cards in Arabic on a phone, and quantity (no cost)
// on the products list. Needs local Supabase.

const password = "a-good-password-1";
test.use({ viewport: { width: 375, height: 700 } });

async function logIn(page: Page, email: string) {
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
  await setLocale("ar");
  await page.goto("/app");
}

test("empty shop shows one step; with stock the owner sees cards, a cashier no money", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Today Shop ${id}`;
  const owner = await signUp(
    `today-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Salem" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);

  // Empty shop: the greeting and one clear button.
  await expect(
    page.getByRole("heading", { name: "أهلاً يا Ahmed، إزاي المحل النهارده؟" }),
  ).toBeVisible();
  const first = page.getByRole("link", { name: "ضيف أول منتج" });
  await expect(first).toBeVisible();
  await expect(page.getByRole("main").getByText("البضاعة")).toHaveCount(0);

  // Two products: one low (2 of min 5, cost 10.00), one fine (10, cost 3.00).
  const products = rowsOf(
    await asAdmin("POST", "products", [
      {
        shop_id: shopId,
        name_en: "Charger",
        name_ar: "شاحن",
        sale_price: 1500,
        min_stock: 5,
      },
      {
        shop_id: shopId,
        name_en: "Cable",
        name_ar: "كابل",
        sale_price: 500,
        min_stock: 2,
      },
    ]),
  );
  // Costs live in product_costs (T-INV-8).
  for (const [i, cost] of [1000, 300].entries())
    await asAdmin("PATCH", `product_costs?product_id=eq.${products[i].id}`, {
      cost_price: cost,
    });
  await asAdmin("POST", "stock_movements", [
    { shop_id: shopId, product_id: products[0].id, type: "opening", qty: 2 },
    { shop_id: shopId, product_id: products[1].id, type: "opening", qty: 10 },
  ]);

  await page.goto("/app");
  await expect(first).toHaveCount(0);
  const lowCard = page
    .getByRole("main")
    .getByRole("link", { name: /قرّب يخلص/ });
  await expect(lowCard).toContainText("1");
  await expect(
    page.getByRole("main").getByText("المنتجات", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText("2", { exact: true }),
  ).toBeVisible();
  // Stock value at cost: 2 x 10.00 + 10 x 3.00 = 50.00
  await expect(page.getByRole("main").getByText("البضاعة")).toBeVisible();
  await expect(page.getByText(/50.00/)).toBeVisible();
  await page.screenshot({ path: "test-results/home-ar-phone.png" });
  await lowCard.click();
  await expect(page).toHaveURL(/\/app\/low-stock$/);

  // The products list: quantity with a low badge, no cost.
  await page.goto("/app/products");
  // Phone: a card per product, with the quantity and the low badge.
  const chargerCard = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: /شاحن/ });
  await expect(chargerCard).toContainText("2");
  await expect(chargerCard).toContainText("قرّب يخلص");
  await expect(
    page.getByRole("main").getByRole("listitem").filter({ hasText: /كابل/ }),
  ).not.toContainText("قرّب يخلص");
  // From md up: the table.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(
    page.getByRole("columnheader", { name: "الموجود" }),
  ).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "التكلفة" })).toHaveCount(
    0,
  );
  const charger = page.getByRole("row", { name: /شاحن/ });
  await expect(charger).toContainText("2");
  await expect(charger).toContainText("قرّب يخلص");
  await expect(page.getByRole("row", { name: /كابل/ })).not.toContainText(
    "قرّب يخلص",
  );
  await page.screenshot({ path: "test-results/products-ar-phone.png" });

  // A cashier: counts, no stock value, no link to the Low stock page.
  const cashier = await signUp(`today-cashier-${id}@example.com`, {}, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const cashierPage = await (await browser.newContext()).newPage();
  await logIn(cashierPage, cashier.user!.email);
  await expect(
    cashierPage.getByRole("main").getByText("المنتجات", { exact: true }),
  ).toBeVisible();
  await expect(cashierPage.getByRole("main").getByText("البضاعة")).toHaveCount(
    0,
  );
  await expect(cashierPage.getByText(/50.00/)).toHaveCount(0);
  await expect(
    cashierPage.getByRole("main").getByRole("link", { name: /قرّب يخلص/ }),
  ).toHaveCount(0);
  expect(await cashierPage.content()).not.toContain("50.00");
});
