import { devices, expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-2 (#16): the products list on a phone-size screen. Search by name,
// SKU or barcode (a scanner types the code and Enter), filter by category,
// page through, and a cashier never sees cost prices.
// Needs local Supabase (`pnpm db:start`).

// A phone: many owners will use one (issue #16 hint).
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
  devices["Pixel 5"];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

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

test("owner: empty state, then search, scan, filter and pages; cashier: no cost", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Products Shop ${id}`;
  const owner = await signUp(
    `products-owner-${id}@example.com`,
    { shop_name: shopName },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;

  // A new shop has no products: the empty state.
  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Products" })
    .click();
  await expect(
    page.getByRole("heading", { name: "No products yet" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Add your first product" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Import CSV/ })).toHaveCount(0); // hidden until INV-8

  // Test data: a category, 2 named products and 25 more (27 = 2 pages).
  const [cables] = rowsOf(
    await asAdmin("POST", "categories", { shop_id: shopId, name: "Cables" }),
  );
  // Every row needs the same fields: in a bulk insert, a missing field is
  // saved as null, not as its default.
  const product = (fields: Record<string, unknown>) => ({
    shop_id: shopId,
    name_ar: null,
    name_en: null,
    sku: null,
    barcode: null,
    category_id: null,
    sale_price: 100,
    ...fields,
  });
  const saved = await asAdmin("POST", "products", [
    ...Array.from({ length: 25 }, (_, n) =>
      product({ name_en: `Filler ${n}` }),
    ),
    product({
      name_ar: "جراب آيفون 15 أسود",
      name_en: "iPhone 15 case, black",
      sku: "CASE-IP15-BLK",
      barcode: "6291041500213",
      sale_price: 15000,
    }),
    product({
      name_en: "USB-C cable",
      sku: "CBL-USBC",
      category_id: cables.id,
      sale_price: 6000,
    }),
  ]);
  expect(saved.status).toBe(201);
  // Costs live in product_costs (T-INV-8): set the two the test looks at.
  for (const [sku, cost] of [
    ["CASE-IP15-BLK", 8000],
    ["CBL-USBC", 3000],
  ] as const) {
    const [p] = rowsOf(
      await asAdmin(
        "GET",
        `products?select=id&shop_id=eq.${shopId}&sku=eq.${sku}`,
      ),
    );
    await asAdmin("PATCH", `product_costs?product_id=eq.${p.id}`, {
      cost_price: cost,
    });
  }

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Products", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("27 products · Page 1 of 2")).toBeVisible();
  // On a phone (this test's viewport) the list is cards, not a table, and
  // a whole card is the link to the product.
  const cards = page
    .getByRole("list", { name: "Products" })
    .getByRole("listitem");
  await expect(page.getByRole("table", { name: "Products" })).toBeHidden();
  await expect(cards).toHaveCount(25);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(cards).toHaveCount(2);
  await cards.first().click();
  await expect(page).toHaveURL(/\/app\/products\/[0-9a-f-]{36}$/);
  await page.goBack();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();

  // From md up (768px) it is a table. Cost is not on the list (T-UX-2); the
  // quantity is. A whole row is one link.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(
    page.getByRole("columnheader", { name: "In stock" }),
  ).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(3); // header + 2
  await page.getByRole("row").nth(1).click();
  await expect(page).toHaveURL(/\/app\/products\/[0-9a-f-]{36}$/);
  await page.goBack();

  // Search by SKU.
  const search = page.getByRole("searchbox", { name: "Search" });
  await search.fill("case-ip15");
  await search.press("Enter");
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(
    page.getByRole("cell", { name: "iPhone 15 case, black" }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: "EGP 150.00" })).toBeVisible();

  // A second search right after: the box is focused with the old text
  // selected, so the scanner's typing replaces it (no clearing by hand).
  await expect(search).toBeFocused();
  await page.keyboard.type("CBL-USBC");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/q=CBL-USBC&/);
  await expect(page.getByRole("cell", { name: /USB-C cable/ })).toBeVisible();

  // A barcode scan (the code, a trailing space, then Enter) opens the
  // product itself (T-INV-7, e2e/barcode-lookup.spec.ts).
  await expect(search).toBeFocused();
  await page.keyboard.type("6291041500213 ");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/products\/[0-9a-f-]{36}$/);
  await page.goto("/app/products");

  // Category filter.
  await search.fill("");
  await page.getByLabel("Category").selectOption({ label: "Cables" });
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByRole("cell", { name: "USB-C cable" })).toBeVisible();

  // Nothing matches.
  await page.goto("/app/products?q=no-such-thing");
  await expect(page.getByText("No products match your search.")).toBeVisible();

  // A cashier: the list, but no cost column and no Add button.
  const cashier = await signUp(
    `products-cashier-${id}@example.com`,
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
  await cashierPage.goto("/app/products?q=CASE-IP15");
  await expect(
    cashierPage
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: "EGP 150.00" }),
  ).toBeVisible(); // phone: a card
  await cashierPage.setViewportSize({ width: 1280, height: 800 }); // md up: table
  await expect(
    cashierPage.getByRole("cell", { name: "EGP 150.00" }),
  ).toBeVisible();
  await expect(
    cashierPage.getByRole("columnheader", { name: "Cost" }),
  ).toHaveCount(0);
  await expect(cashierPage.getByText("EGP 80.00")).toHaveCount(0);
  // Not even hidden in the raw page (scripts and React Server Components data).
  expect(await cashierPage.content()).not.toContain("80.00");
  await expect(
    cashierPage.getByRole("link", { name: "Add product" }),
  ).toHaveCount(0);
});
