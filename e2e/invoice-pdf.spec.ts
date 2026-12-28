import { readFile } from "node:fs/promises";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";

import {
  asAdmin,
  asStorageUser,
  asUser,
  rowsOf,
  signUp,
} from "../src/test/local-supabase";

// T-SAL-7 (#33): the invoice as a PDF, sent on WhatsApp, and the 80 mm receipt. Needs local Supabase (`pnpm db:start`).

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

/** Where "Share on WhatsApp" leads, without going to WhatsApp. */
async function share(page: Page, sale: string) {
  const res = await page.request.get(`${sale}/share`, { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  return new URL(res.headers().location, origin);
}

test("share on WhatsApp: the customer's chat, and a link that ends in 7 days", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.karim, "ar");
  const sale = await sell(page);
  const shareLink = page.getByRole("link", { name: "ابعتها على واتساب" });
  await expect(shareLink).toHaveAttribute("target", "_blank");
  await expect(shareLink).toHaveAttribute("href", /\/share$/);

  // A walk-in: WhatsApp asks who.
  const chat = await share(page, sale);
  expect(chat.origin + chat.pathname).toBe("https://wa.me/");
  const message = chat.searchParams.get("text")!;
  expect(message).toContain(shop.name);
  expect(message).toContain("INV-0001");

  // The customer has no account here: the link alone opens the PDF...
  const link = message.match(/https?:\S+/)![0];
  const opened = await fetch(link);
  expect(opened.status).toBe(200);
  expect(opened.headers.get("content-type")).toBe("application/pdf");
  const doc = await getDocumentProxy(
    new Uint8Array(await opened.arrayBuffer()),
  );
  expect((await extractText(doc, { mergePages: true })).text).toContain(
    "301.00",
  );
  // ...for 7 days, and not without its signature.
  const token = new URL(link).searchParams.get("token")!;
  const { iat, exp } = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString(),
  );
  expect(exp - iat).toBe(7 * 24 * 60 * 60);
  expect((await fetch(link.replace(/token=.*/, "token=x"))).ok).toBe(false);

  // Again works too (it replaces the file). Another cashier can't.
  expect((await share(page, sale)).hostname).toBe("wa.me");
  const sara = await logIn(browser, shop.sara);
  const refused = await sara.request.get(`${sale}/share`, { maxRedirects: 0 });
  expect(refused.status()).toBe(404);
});

test("with a customer, their own chat opens", async ({ browser }) => {
  const shop = await makeShop();
  const mahmoud = rowsOf(
    await asAdmin("POST", "contacts", {
      shop_id: shop.shopId,
      name: "Ustaz Mahmoud",
      phone: "+201001234567",
    }),
  )[0].id as string;
  const product = rowsOf(
    await asAdmin("GET", `products?shop_id=eq.${shop.shopId}&select=id`),
  )[0].id;
  const id = crypto.randomUUID();
  const sold = await asUser(shop.ownerUser, "POST", "rpc/quick_sale", {
    p_shop_id: shop.shopId,
    p_id: id,
    p_lines: [{ product_id: product, qty: 1 }],
    p_total: 15050,
    p_contact_id: mahmoud,
  });
  expect(sold.status, JSON.stringify(sold.body)).toBeLessThan(300);

  const page = await logIn(browser, shop.owner);
  const chat = await share(page, `${origin}/app/sales/${id}`);
  expect(chat.pathname).toBe("/201001234567");
  // If the link can't be made, the invoice page says so.
  await page.goto(`/app/sales/${id}?share=failed`);
  await expect(page.getByRole("alert").first()).toContainText(
    "The link couldn't be made",
  );
});

test("the receipt fits 80 mm paper, with the logo and nothing cut", async ({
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
  await asAdmin("PATCH", `products?shop_id=eq.${shop.shopId}`, {
    name_ar: `كابل شاحن سريع طويل جدا من Type-C إلى Type-C ${"W".repeat(60)}`,
    sale_price: 123456789,
  });
  for (const locale of ["ar", "en"]) {
    const page = await logIn(browser, shop.karim, locale);
    await page.goto("/app/quick-sale");
    const box = page.locator("main input").first();
    await expect(box).toBeEditable();
    await box.fill(CABLE);
    await box.press("Enter");
    await expect(page.getByText(/1,234,567\.89/).first()).toBeVisible();
    await page.keyboard.press("F9");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/receipt$/);
    const receipt = page.getByRole("article");
    await expect(receipt.getByRole("img", { name: shop.name })).toBeVisible();

    // 80 mm is 302 px. Printers print about 72 mm of it.
    await page.setViewportSize({ width: 302, height: 900 });
    await page.emulateMedia({ media: "print" });
    const { left, right, cut } = await receipt.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      const cut = [...el.querySelectorAll("*")]
        .filter((child) => {
          const box = child.getBoundingClientRect();
          return box.left < left - 1 || box.right > right + 1;
        })
        .map((child) => child.outerHTML);
      return { left, right, cut };
    });
    expect(cut).toEqual([]);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(302);
    const millimetres = ((right - left) / 96) * 25.4;
    expect(millimetres).toBeGreaterThan(70);
    expect(millimetres).toBeLessThanOrEqual(72.1);

    // The real thing: one page of 80 mm paper, no browser margins.
    const printed = await page.pdf({ width: "80mm", height: "250mm" });
    expect((await getDocumentProxy(new Uint8Array(printed))).numPages).toBe(1);
  }
});

test("the logo is slow, then broken: two Enters print one receipt, without it", async ({
  browser,
}) => {
  const shop = await makeShop();
  // The shop says it has a logo, but the file can't be opened.
  await asStorageUser(
    shop.ownerUser,
    "POST",
    `shop-logos/${shop.shopId}/logo`,
    { bytes: png, type: "image/png" },
  );
  await asAdmin("PATCH", `shops?id=eq.${shop.shopId}`, {
    logo_url: `${shop.shopId}/logo`,
  });
  const page = await logIn(browser, shop.karim);
  await page.addInitScript(() => {
    window.print = () => {
      document.body.dataset.printed = `${document.body.dataset.printed ?? ""}x`;
    };
  });
  // The logo is still loading when Enter is pressed: held until both Enters
  // are in, then broken. (A fixed delay was over on a busy machine before
  // Enter came, and then nothing was left to wait for.)
  let logoArrives = () => {};
  const held = new Promise<void>((resolve) => (logoArrives = resolve));
  // Only the receipt's logo: the till before it is a full page load, which
  // waits for its pictures. Once the till has loaded, every logo asked for
  // is the receipt's (its address may not say /receipt yet).
  let tillLoaded = false;
  page.on("load", () => {
    if (page.url().endsWith("/app/quick-sale")) tillLoaded = true;
  });
  await page.route("**/storage/v1/object/sign/**", async (route) => {
    if (tillLoaded) await held;
    await route.abort();
  });
  await sell(page);
  await expect(
    page.getByRole("button", { name: "Print receipt" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  // Still waiting for the logo: nothing printed yet.
  expect(await page.locator("body[data-printed]").count()).toBe(0);
  logoArrives();
  await expect(page.locator("body[data-printed]")).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(page.locator("body")).toHaveAttribute("data-printed", "x");
  await expect(page.getByRole("article").getByRole("img")).toHaveCount(0);
});
