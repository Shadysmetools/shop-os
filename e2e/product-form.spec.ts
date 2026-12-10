import { devices, expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-2 (#16): add and edit products on a phone-size screen.
// Needs local Supabase (`pnpm db:start`).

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

test("owner adds a product, sees SKU taken and the below-cost warning, then edits", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const owner = await signUp(
    `form-owner-${id}@example.com`,
    { shop_name: `Form Shop ${id}` },
    password,
  );
  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email);

  // From the empty state to the form.
  await page.goto("/app/products");
  await page.getByRole("link", { name: "Add your first product" }).click();
  await expect(
    page.getByRole("heading", { name: "Add product" }),
  ).toBeVisible();

  // Saving with no name: the error shows and the name box gets the focus
  // (on a phone the error could be off-screen otherwise).
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(
    page.getByText("Enter the product name in Arabic or English"),
  ).toBeVisible();
  await expect(page.getByLabel("Product name")).toBeFocused();

  const fill = async (fields: Record<string, string>) => {
    for (const [label, value] of Object.entries(fields))
      await page.getByLabel(label, { exact: true }).fill(value);
  };
  // T-UX-4: the English name, SKU and cost are under "More details".
  await page.getByText("More details").click();
  await fill({
    "Name in English": "iPhone 15 case black",
    SKU: "CASE-IP15-BLK",
    "Cost price": "80",
    "Sale price": "150",
  });
  await expect(page.getByText("Margin: 46.7%")).toBeVisible();
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  // Phone viewport: the product is a card.
  const card = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: /iPhone 15 case black/ });
  await expect(card).toBeVisible();
  await expect(card).toContainText("EGP 150.00");

  // Same SKU again: "SKU already used", and what I typed is still there.
  await page.getByRole("link", { name: "Add product" }).click();
  await page.getByText("More details").click();
  await fill({ "Name in English": "Another case", SKU: "CASE-IP15-BLK" });
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByText("SKU already used")).toBeVisible();
  await expect(page.getByLabel("Name in English")).toHaveValue("Another case");

  // Price below cost: a warning, but it still saves.
  await fill({ SKU: "CASE-2", "Cost price": "200", "Sale price": "150" });
  await expect(
    page.getByText(
      "The sale price is lower than the cost. You can still save.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  await expect(page.getByRole("link", { name: /Another case/ })).toBeVisible();

  // Edit: the name opens the product page (T-INV-3), "Edit product" the
  // form, filled in.
  await page.getByRole("link", { name: "iPhone 15 case black" }).click();
  await page.getByRole("link", { name: "Edit product" }).click();
  await expect(
    page.getByRole("heading", { name: "Edit product" }),
  ).toBeVisible();
  await expect(page.getByLabel("Sale price")).toHaveValue("150.00");
  await fill({ "Sale price": "175.50" });
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  await expect(
    page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: "EGP 175.50" }),
  ).toBeVisible();
});

test("the form is right-to-left in Arabic; a cashier can't add or edit", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Form RTL ${id}`;
  const owner = await signUp(
    `form-rtl-${id}@example.com`,
    { shop_name: shopName },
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
      name_ar: "شاحن سريع",
      sale_price: 40000,
    }),
  );

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email, "ar");
  await page.goto("/app/products/new");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: "إضافة منتج" })).toBeVisible();
  // The name box follows the page: right-to-left in Arabic.
  expect(
    await page
      .getByLabel("اسم المنتج")
      .evaluate((el) => getComputedStyle(el).direction),
  ).toBe("rtl");
  await page.getByText("تفاصيل أكتر").click();
  // A negative margin keeps its minus on the left in Arabic ("-25%").
  await page.getByLabel("سعر التكلفة").fill("200");
  await page.getByLabel("سعر البيع").fill("١٦٠");
  await expect(page.locator('bdi[dir="ltr"]')).toHaveText("-25%");
  // Letters are allowed in barcodes: no number-only keypad.
  await expect(page.getByLabel("الباركود")).not.toHaveAttribute(
    "inputmode",
    "numeric",
  );

  const cashier = await signUp(`form-cashier-${id}@example.com`, {}, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const cashierPage = await (await browser.newContext()).newPage();
  await logIn(cashierPage, cashier.user!.email);
  await cashierPage.goto("/app/products/new");
  await expect(cashierPage.getByText("Not allowed")).toBeVisible();
  await cashierPage.goto(`/app/products/${product.id}/edit`);
  await expect(cashierPage.getByText("Not allowed")).toBeVisible();
  // The name opens the product page, which has no "Edit" for a cashier.
  await cashierPage.goto("/app/products");
  await cashierPage.getByRole("link", { name: /شاحن سريع/ }).click();
  await expect(cashierPage).toHaveURL(
    new RegExp(`/app/products/${product.id}$`),
  );
  await expect(
    cashierPage.getByRole("link", { name: "تعديل المنتج" }),
  ).toHaveCount(0);
});
