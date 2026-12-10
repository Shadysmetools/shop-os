import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-7 (#21): a USB barcode scanner types the code and presses Enter in
// the products search box. A known barcode opens the product; an unknown
// one offers "Create product with this barcode" (owner, manager). Stock of
// a product sold by kg shows decimals. Needs local Supabase (`pnpm db:start`).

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

// What a scanner does: types fast into the focused box, then Enter. The
// page focuses (and selects) the box once it has loaded: wait for that, or
// the select lands in the middle of the typing.
async function scan(page: Page, code: string) {
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeFocused();
  await page.keyboard.type(`${code} `);
  await page.keyboard.press("Enter");
}

test("scan: a known barcode opens the product, an unknown one offers to create it", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Scan Shop ${id}`;
  const owner = await signUp(
    `scan-owner-${id}@example.com`,
    { shop_name: shopName },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;

  // Sugar, sold by kg, 2.5 kg in stock.
  const [sugar] = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "Sugar",
      barcode: "6221000000017",
      unit: "kg",
      sale_price: 3500,
    }),
  );
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: sugar.id,
    qty: 2.5,
    type: "opening",
    created_by: owner.user!.id,
  });

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);
  await page.goto("/app/products");

  // A known barcode: the product opens, and its stock shows 2.5 kg.
  await scan(page, "6221000000017");
  await expect(page).toHaveURL(`/app/products/${sugar.id}`);
  await expect(page.getByRole("heading", { name: "Sugar" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "On hand" }).locator("p"),
  ).toHaveText(/^2\.5\sKilogram$/);
  // Back goes to the list, not to the scan again.
  await page.goBack();
  await expect(page).toHaveURL("/app/products");

  // An unknown barcode: no product, an offer to create one.
  await scan(page, "6221000000999");
  await expect(
    page.getByText("No product has the barcode 6221000000999."),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Create product with this barcode" })
    .click();
  await expect(page).toHaveURL("/app/products/new?barcode=6221000000999");
  await expect(page.getByLabel("Barcode")).toHaveValue("6221000000999");
  await page.getByLabel("Name in English").fill("Rice");
  await page.getByLabel("Sale price").fill("40");
  await page.getByRole("button", { name: "Save product" }).click();
  // Saved: back on the list (as after any new product).
  await expect(page).toHaveURL("/app/products");
  await expect(page.getByRole("cell", { name: "Rice" })).toBeVisible();

  // Scanning it now opens the new product.
  await scan(page, "6221000000999");
  await expect(page.getByRole("heading", { name: "Rice" })).toBeVisible();

  // Typing a name that matches nothing never offers a barcode.
  await page.goto("/app/products?q=no-such-thing");
  await expect(page.getByText("No products match your search.")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Create product with this barcode" }),
  ).toHaveCount(0);

  // A cashier may scan too, but can't create products: no offer.
  const cashier = await signUp(`scan-cashier-${id}@example.com`, {}, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const cashierPage = await (await browser.newContext()).newPage();
  await logIn(cashierPage, cashier.user!.email);
  await cashierPage.goto("/app/products");
  await scan(cashierPage, "6221000000017");
  await expect(cashierPage).toHaveURL(`/app/products/${sugar.id}`);
  await cashierPage.goto("/app/products");
  await scan(cashierPage, "6221000000888");
  await expect(
    cashierPage.getByText("No product has the barcode 6221000000888."),
  ).toBeVisible();
  await expect(
    cashierPage.getByRole("link", { name: "Create product with this barcode" }),
  ).toHaveCount(0);
});
