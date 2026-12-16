import { readFile } from "node:fs/promises";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";

import {
  asAdmin,
  asStorageUser,
  rowsOf,
  signUp,
} from "../src/test/local-supabase";

// T-SAL-7 (#33): the invoice as a PDF. Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const CABLE = "6221000000079";
// The smallest valid PNG (1x1 pixel).
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `محل ${id}`;
  const owner = await signUp(
    `pdf-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hany Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const cashiers = await Promise.all(
    ["karim", "sara"].map(async (who) => {
      const { user } = await signUp(
        `pdf-${who}-${id}@example.com`,
        { full_name: who },
        password,
      );
      await asAdmin("POST", "shop_members", {
        shop_id: shopId,
        user_id: user!.id,
        role: "cashier",
      });
      return user!.email!;
    }),
  );
  const product = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopId,
      name_en: "Charging cable",
      name_ar: "كابل شاحن",
      barcode: CABLE,
      sale_price: 15050,
      unit: "piece",
    }),
  )[0].id as string;
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: product,
    qty: 20,
    type: "opening",
  });
  return {
    name,
    shopId,
    owner: owner.user!.email!,
    ownerUser: owner.user!,
    karim: cashiers[0],
    sara: cashiers[1],
  };
}

async function logIn(browser: Browser, email: string, locale = "en") {
  const context = await browser.newContext();
  const language = (value: string) =>
    context.addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await language("en");
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await language(locale);
  return page;
}

/** Sells 2 cables for cash. The receipt is open; gives back the sale's page. */
async function sell(page: Page) {
  await page.goto("/app/quick-sale");
  const box = page.locator("main input").first();
  await expect(box).toBeEditable();
  await box.fill(CABLE);
  await box.press("Enter");
  await expect(page.getByText(/150\.50/).first()).toBeVisible();
  await box.fill(CABLE);
  await box.press("Enter");
  await expect(page.getByText(/301\.00/).first()).toBeVisible();
  await page.keyboard.press("F9");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/receipt$/);
  return page.url().replace(/\/receipt$/, "");
}

async function download(page: Page, name: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name, exact: true }).click(),
  ]);
  const bytes = await readFile(await file.path());
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  return {
    name: file.suggestedFilename(),
    text,
    raw: bytes.toString("latin1"),
  };
}

test("the invoice downloads as a PDF: in Arabic, with the logo", async ({
  browser,
}) => {
  const shop = await makeShop();
  await asStorageUser(
    shop.ownerUser,
    "POST",
    `shop-logos/${shop.shopId}/logo`,
    { bytes: png, type: "image/png" },
  );
  await asAdmin("PATCH", `shops?id=eq.${shop.shopId}`, {
    logo_url: `${shop.shopId}/logo`,
  });
  const page = await logIn(browser, shop.karim, "ar");
  const sale = await sell(page);

  // From the receipt...
  const pdf = await download(page, "نزّل الفاتورة PDF");
  expect(pdf.name).toBe("INV-0001.pdf");
  for (const part of [shop.name.slice(4), "INV-0001", "كابل شاحن", "301.00"])
    expect(pdf.text).toContain(part);
  expect(pdf.raw).toContain("/Subtype /Image");
  // ...and from the invoice.
  await page.goto(sale);
  expect((await download(page, "نزّل الفاتورة PDF")).name).toBe("INV-0001.pdf");
});

test("only for who may see the invoice, and not a cancelled one", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim);
  const sale = await sell(page);
  expect((await page.request.get(`${sale}/pdf`)).status()).toBe(200);

  // Another cashier (D4), an address that isn't an id, nobody.
  const sara = await logIn(browser, shop.sara);
  expect((await sara.request.get(`${sale}/pdf`)).status()).toBe(404);
  expect((await page.request.get("/app/sales/nope/pdf")).status()).toBe(404);
  const nobody = await (await browser.newContext()).newPage();
  await nobody.goto(`${sale}/pdf`);
  await expect(nobody).toHaveURL(/\/login$/);

  const owner = await logIn(browser, shop.owner);
  await owner.goto(sale);
  await expect(owner.getByRole("link", { name: "Download PDF" })).toBeVisible();
  await owner.getByRole("button", { name: "Cancel invoice" }).click();
  await owner.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(owner.getByText("Cancelled").first()).toBeVisible();
  await expect(owner.getByRole("link", { name: "Download PDF" })).toHaveCount(
    0,
  );
  expect((await owner.request.get(`${sale}/pdf`)).status()).toBe(404);
});
