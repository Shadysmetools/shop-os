import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-UX-4 (#113), part 1: adding a product takes a few seconds on a phone.
// 3 fields (name, sale price, opening quantity), the rest under "More
// details", the opening quantity saved in the same step, and a Save bar
// that stays reachable. 390x844, Arabic and English. Needs local Supabase.

const phone = { width: 390, height: 844 };
const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function ownerOnPhone(browser: Browser, locale: "ar" | "en") {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Quick Add ${id}`;
  const owner = await signUp(
    `quick-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Quick" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
  const page = await (await browser.newContext({ viewport: phone })).newPage();
  const setLocale = (value: string) =>
    page.context().addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(owner.user!.email!);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await setLocale(locale);
  return { page, id, shopId };
}

const visibleTextboxes = (page: Page) =>
  page.getByRole("main").getByRole("textbox").filter({ visible: true });

test("Arabic: 3 fields, the opening quantity becomes the stock", async ({
  browser,
}) => {
  const { page, id } = await ownerOnPhone(browser, "ar");
  await page.goto("/app/products/new");

  // Only name, sale price and opening quantity until "More details".
  await expect(visibleTextboxes(page)).toHaveCount(3);
  await expect(page.getByLabel("اسم المنتج")).toBeVisible();
  await expect(page.getByLabel("سعر البيع")).toBeVisible();
  await expect(page.getByLabel("الكمية اللي عندك دلوقتي")).toBeVisible();
  await expect(page.getByLabel("سعر التكلفة")).toBeHidden();
  await expect(page.getByText("تفاصيل أكتر")).toBeVisible();

  const name = `شاحن سريع ${id}`;
  await page.getByLabel("اسم المنتج").fill(name);
  await page.getByLabel("سعر البيع").fill("١٥٠");
  await page.getByLabel("الكمية اللي عندك دلوقتي").fill("٥");
  await page.getByRole("button", { name: "احفظ" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);

  await page.getByRole("link", { name }).first().click();
  await expect(
    page.getByRole("region", { name: "الموجود دلوقتي" }).locator("p"),
  ).toHaveText(/^5\sقطعة$/);
  await expect(
    page.getByRole("list", { name: "سجل الحركة" }).getByRole("listitem"),
  ).toHaveCount(1);
  // Adjust stock in Arabic (T-UX-4 part 2): big زوّد / انقص, then reasons.
  await page.getByRole("radio", { name: "انقص", exact: true }).check();
  await page.getByRole("radio", { name: "تالف", exact: true }).check();
  await page.getByLabel("الكمية", { exact: true }).fill("٢");
  await page.getByRole("button", { name: "احفظ" }).click();
  await expect(
    page.getByRole("region", { name: "الموجود دلوقتي" }).locator("p"),
  ).toHaveText(/^3\sقطعة$/);
  await page.screenshot({ path: "test-results/adjust-stock-ar.png" });
});

test("English: More details, the below-cost warning, and a refused opening saves nothing", async ({
  browser,
}) => {
  const { page, id, shopId } = await ownerOnPhone(browser, "en");
  await page.goto("/app/products/new");

  await page.getByLabel("Product name").fill(`Cable ${id}`);
  await page.getByLabel("Sale price").fill("100");
  await page.getByLabel("Quantity you have now").fill("2.5");
  // No cost typed yet: no "Margin: 100%" (it would be wrong).
  await expect(page.getByText(/Margin/)).toHaveCount(0);

  await page.getByText("More details").click();
  await expect(page.getByLabel("Cost price")).toBeVisible();
  await page.getByLabel("Cost price").fill("120");
  // The warning still shows, and still doesn't block.
  await expect(
    page.getByText("The sale price is lower than the cost", { exact: false }),
  ).toBeVisible();
  await page.getByLabel("SKU").fill(`CBL-${id}`);

  // 2.5 pieces: refused on its field, nothing saved.
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(
    page.getByText("Pieces and boxes are whole numbers"),
  ).toBeVisible();
  await expect(page.getByLabel("Quantity you have now")).toBeFocused();
  // The unit is the way out (sold by kg?): More details opens to show it.
  await page.getByText("More details").click(); // close it
  await expect(page.getByLabel("Unit")).toBeHidden();
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByLabel("Unit")).toBeVisible();
  expect(
    rowsOf(
      await asAdmin(
        "GET",
        `products?select=id&sku=eq.CBL-${id}&shop_id=eq.${shopId}`,
      ),
    ),
  ).toEqual([]);

  await page.getByLabel("Quantity you have now").fill("3");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  const [saved] = rowsOf(
    await asAdmin(
      "GET",
      `products?select=id,sku,sale_price,product_costs(cost_price)&sku=eq.CBL-${id}`,
    ),
  );
  expect(saved).toMatchObject({
    sku: `CBL-${id}`,
    sale_price: 10000,
    product_costs: [{ cost_price: 12000 }],
  });
});

test("an error inside More details opens it and goes to the field", async ({
  browser,
}) => {
  const { page, id, shopId } = await ownerOnPhone(browser, "en");
  await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: "Taken",
    sku: `TAKEN-${id}`,
  });
  await page.goto("/app/products/new");
  await page.getByLabel("Product name").fill(`Another ${id}`);
  await page.getByLabel("Sale price").fill("10");
  await page.getByText("More details").click();
  await page.getByLabel("SKU").fill(`TAKEN-${id}`);
  // Close it again: the error must open it by itself.
  await page.getByText("More details").click();
  await expect(page.getByLabel("SKU")).toBeHidden();
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByLabel("SKU")).toBeVisible();
  await expect(page.getByLabel("SKU")).toBeFocused();
});

test("phone: the Save bar stays on screen, also while typing", async ({
  browser,
}) => {
  const { page } = await ownerOnPhone(browser, "en");
  await page.goto("/app/products/new");
  await page.getByText("More details").click(); // a long form
  const save = page.getByRole("button", { name: "Save product" });
  const inView = async () => {
    const box = (await save.boundingBox())!;
    return box.y >= 0 && box.y + box.height <= phone.height;
  };

  // At the top of a long form, Save is already on screen (sticky).
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await inView()).toBe(true);
  expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(48);

  // Typing (the keyboard is open): the tab bar steps aside, Save stays.
  await page.getByLabel("Product name").focus();
  await expect(
    page.getByRole("navigation", { name: "Main menu" }),
  ).toBeHidden();
  expect(await inView()).toBe(true);
  await page.getByLabel("Product name").blur();
  await expect(
    page.getByRole("navigation", { name: "Main menu" }),
  ).toBeVisible();
});

test("edit: every field shows, no opening quantity", async ({ browser }) => {
  const { page, shopId } = await ownerOnPhone(browser, "en");
  const [product] = rowsOf(
    await asAdmin("POST", "products", { shop_id: shopId, name_en: "Edit me" }),
  );
  await page.goto(`/app/products/${product.id}/edit`);
  await expect(page.getByLabel("Cost price")).toBeVisible();
  await expect(page.getByLabel("SKU")).toBeVisible();
  await expect(page.getByLabel("Quantity you have now")).toHaveCount(0);
});

test("phone: the keyboard resizes the page, so the Save bar stays above it", async ({
  browser,
}) => {
  const { page } = await ownerOnPhone(browser, "en");
  await page.goto("/app/products/new");
  // Android Chrome: without this the keyboard covers the bottom bars.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /interactive-widget=resizes-content/,
  );
});

test("phone: tapping a radio button (no keyboard) keeps the tab bar", async ({
  browser,
}) => {
  const { page, shopId } = await ownerOnPhone(browser, "en");
  const [product] = rowsOf(
    await asAdmin("POST", "products", { shop_id: shopId, name_en: "Radio" }),
  );
  await page.goto(`/app/products/${product.id}`);
  const nav = page.getByRole("navigation", { name: "Main menu" });
  const add = page.getByRole("radio", { name: "Add", exact: true });
  await add.check();
  await expect(add).toBeFocused();
  await expect(nav).toBeVisible();
});
