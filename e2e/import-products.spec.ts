import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-5: the owner imports products from a CSV saved by Excel (UTF-8
// with BOM, Arabic): preview with row errors, then only the good rows are
// imported with their opening stock. And 2,000 rows in under 30 seconds.
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const bom = "﻿";
const header =
  "الاسم بالعربي,الاسم بالإنجليزي,كود المنتج,الباركود,الوحدة,سعر البيع,سعر التكلفة,أقل كمية,الكمية الحالية";

async function ownerOnImportPage(page: Page, id: string) {
  const shopName = `Import Shop ${id}`;
  const email = `import-${id}@example.com`;
  await signUp(email, { shop_name: shopName }, password);
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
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
  return shopId;
}

const chooseFile = (page: Page, text: string) =>
  page.getByLabel("2. Choose your CSV file").setInputFiles({
    name: "products.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(bom + text, "utf8"),
  });

test("preview shows Arabic and row errors; import adds only the good rows with stock", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopId = await ownerOnImportPage(page, id);
  await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: "Old cable",
    sku: `OLD-${id}`,
  });

  await page.goto("/app/products");
  await page.getByRole("link", { name: "Import from CSV" }).click();
  await expect(page).toHaveURL(/\/app\/products\/import$/);
  await chooseFile(
    page,
    [
      header,
      `شاحن سامسونج ${id},Samsung charger,CHG-${id},,قطعة,150,120,2,10`,
      `زيت زيتون ${id},,OIL-${id},,لتر,95.50,80,,4.5`,
      `سكر ${id},,,,,,,,`,
      `شاي ${id},,CHG-${id},,,20,,,`,
      `بن ${id},,OLD-${id},,,30,,,`,
    ].join("\r\n"),
  );
  await page.getByRole("button", { name: "Preview" }).click();

  await expect(page.getByText("2 of 5 rows are ready.")).toBeVisible();
  const table = page.getByRole("table", {
    name: "The first 20 rows of the file",
  });
  await expect(table).toContainText(`شاحن سامسونج ${id}`);
  const problems = page.getByRole("list", { name: /Rows with problems/ });
  await expect(problems).toContainText("Row 4: Enter a sale price");
  await expect(problems).toContainText(
    "Row 5: This SKU is on an earlier row of the file",
  );
  await expect(problems).toContainText("Row 6: SKU already used");

  await page.getByRole("button", { name: "Import 2 products" }).click();
  await expect(page.getByText("Imported 2 products.")).toBeVisible();
  await expect(
    page.getByText("3 rows with problems were skipped."),
  ).toBeVisible();

  const imported = rowsOf(
    await asAdmin(
      "GET",
      `products?select=name_ar,sale_price,unit,stock_movements(qty,type)&shop_id=eq.${shopId}&sku=neq.OLD-${id}&order=name_ar`,
    ),
  );
  expect(imported).toEqual([
    {
      name_ar: `زيت زيتون ${id}`,
      sale_price: 9550,
      unit: "liter",
      stock_movements: [{ qty: 4.5, type: "opening" }],
    },
    {
      name_ar: `شاحن سامسونج ${id}`,
      sale_price: 15000,
      unit: "piece",
      stock_movements: [{ qty: 10, type: "opening" }],
    },
  ]);

  await page.getByRole("link", { name: "See my products" }).click();
  await expect(
    // In English the list shows the English name.
    page.getByText("Samsung charger").filter({ visible: true }).first(),
  ).toBeVisible();
});

test("2,000 rows import in under 30 seconds", async ({ page }) => {
  test.setTimeout(90_000);
  const id = crypto.randomUUID().slice(0, 8);
  const shopId = await ownerOnImportPage(page, id);
  await page.goto("/app/products/import");
  const rows = Array.from(
    { length: 2000 },
    (_, i) => `منتج ${i},Product ${i},P${i}-${id},,قطعة,${10 + i},5,1,${i % 7}`,
  );
  await chooseFile(page, [header, ...rows].join("\r\n"));

  const started = Date.now();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("2,000 of 2,000 rows are ready.")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Import 2,000 products" }).click();
  await expect(page.getByText("Imported 2,000 products.")).toBeVisible({
    timeout: 30_000,
  });
  expect(Date.now() - started).toBeLessThan(30_000);

  const count = await asAdmin(
    "GET",
    `products?select=id&shop_id=eq.${shopId}&limit=1`,
  );
  expect(count.status).toBe(200);
  const counted = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/products?select=id&shop_id=eq.${shopId}`,
    {
      method: "HEAD",
      headers: {
        apikey: process.env.SUPABASE_SECRET_KEY!,
        Prefer: "count=exact",
      },
    },
  );
  expect(counted.headers.get("content-range")).toMatch(/\/2000$/);
});

test("a SKU taken after the preview: checked again at import; a new preview clears the message", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopId = await ownerOnImportPage(page, id);
  await page.goto("/app/products/import");
  await chooseFile(page, [header, `شاي ${id},,TEA-${id},,,20,,,`].join("\r\n"));
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("1 of 1 rows are ready.")).toBeVisible();

  // Someone adds a product with the same SKU in the meantime: the import
  // checks the file again and finds nothing left to import.
  await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: "Tea added meanwhile",
    sku: `TEA-${id}`,
  });
  await page.getByRole("button", { name: "Import 1 product" }).click();
  const nothing = page.getByText(/No row is ready to import/);
  await expect(nothing).toBeVisible();
  const mine = rowsOf(
    await asAdmin("GET", `products?select=id&shop_id=eq.${shopId}`),
  );
  expect(mine).toHaveLength(1); // only the one added meanwhile

  // A new preview shows why, and the old message is gone.
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("0 of 1 rows are ready.")).toBeVisible();
  await expect(nothing).toHaveCount(0);
});

test("the file box is ours, in Arabic: no 'No file chosen' from the browser", async ({
  page,
}) => {
  const longName = `${"products-december-".repeat(5)}(2).csv`;
  await ownerOnImportPage(page, crypto.randomUUID().slice(0, 8));
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "ar", url: "http://localhost:3000" },
    ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/products/import");
  await expect(page.getByText("لسه مختارتش ملف")).toBeVisible();
  // The browser's own box (always in the browser's language) is hidden.
  await expect(page.locator("#import-file")).toBeHidden();

  const choose = page.getByRole("button", { name: "اختار ملف", exact: true });
  expect((await choose.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Keyboard: one stop, our button, right after the template links.
  await page.getByRole("link", { name: "نموذج بعناوين إنجليزي" }).focus();
  await page.keyboard.press("Tab");
  await expect(choose).toBeFocused();
  await expect(choose).toHaveAccessibleDescription(/لسه مختارتش ملف/);

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    choose.click(),
  ]);
  await chooser.setFiles({
    name: longName,
    mimeType: "text/csv",
    buffer: Buffer.from(bom + header, "utf8"),
  });
  await expect(page.getByText(longName)).toBeVisible();
  const change = page.getByRole("button", { name: "غيّر الملف", exact: true });
  await expect(change).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  // The whole long name shows, not "products-dec…".
  expect(
    await page
      .getByText(longName)
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);

  // The file really goes to the preview.
  await page.getByRole("button", { name: "معاينة", exact: true }).click();
  await expect(page.getByText("مفيش منتجات تحت سطر العناوين.")).toBeVisible();

  // "Change file" forgets the old pick first: without that the browser
  // ignores the same file, fixed in Excel and picked again.
  await Promise.all([page.waitForEvent("filechooser"), change.click()]);
  expect(await page.locator("#import-file").inputValue()).toBe("");
});
