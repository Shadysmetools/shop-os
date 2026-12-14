import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// The connection drops while a form is being saved: what was typed stays, and
// the form says so. The worst case each time: it WAS saved, and only the
// answer got lost. Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function ownerPage(browser: Browser) {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Lost ${id}`;
  const { user } = await signUp(
    `lost-${id}@example.com`,
    { shop_name: shopName },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
  const context = await browser.newContext();
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(user!.email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  return { page, shopId };
}

const count = async (path: string) => rowsOf(await asAdmin("GET", path)).length;

/** Tap the button; the server does its work, but its answer never arrives. */
async function tapAndLoseAnswer(page: Page, button: string, says: RegExp) {
  await page.route("**/app/**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch({ maxRedirects: 0 });
    await route.abort();
  });
  const lost = page.waitForEvent("requestfailed", (r) => r.method() === "POST");
  await page.getByRole("button", { name: button, exact: true }).click();
  await lost;
  await expect(page.getByRole("alert").filter({ hasText: says })).toBeVisible();
  await page.unroute("**/app/**");
}

async function addContact(shopId: string) {
  const contact = await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
  });
  return rowsOf(contact)[0].id as string;
}
async function addProduct(shopId: string) {
  const product = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: "Tea",
    sale_price: 1000,
  });
  return rowsOf(product)[0].id as string;
}

const again = /No answer.*won't be saved twice/;
const check = /No answer.*new tab/;

test("a new product: check first, what I typed is still there", async ({
  browser,
}) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/products/new");
  await page.getByLabel("Product name").fill("شاي");
  await page.getByLabel("Sale price").fill("12.50");
  await tapAndLoseAnswer(page, "Save product", check);
  await expect(page.getByLabel("Product name")).toHaveValue("شاي");
  await expect(page.getByLabel("Sale price")).toHaveValue("12.50");
  expect(await count(`products?select=id&shop_id=eq.${shopId}`)).toBe(1);
});

test("editing a product: lost twice, then saved", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  const id = await addProduct(shopId);
  await page.goto(`/app/products/${id}/edit`);
  await page.getByLabel("Sale price").fill("99");
  await tapAndLoseAnswer(page, "Save product", again);
  await tapAndLoseAnswer(page, "Save product", again);
  await expect(page.getByLabel("Sale price")).toHaveValue("99");
  await page.getByRole("button", { name: "Save product", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
});

test("a category: saving again says it's there", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/products/categories");
  await page.getByLabel("New category").fill("Drinks");
  await tapAndLoseAnswer(page, "Add category", /No answer.*already have this/);
  await expect(page.getByLabel("New category")).toHaveValue("Drinks");
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  await expect(page.getByText(/already have a category/)).toBeVisible();
  expect(await count(`categories?select=id&shop_id=eq.${shopId}`)).toBe(1);
});

test("in Arabic", async ({ browser }) => {
  const { page } = await ownerPage(browser);
  await page
    .context()
    .addCookies([{ name: "NEXT_LOCALE", value: "ar", url: origin }]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/app/products/new");
  await page.getByLabel("اسم المنتج").fill("شاي");
  await page.getByLabel("سعر البيع").fill("12.50");
  await tapAndLoseAnswer(page, "احفظ", /مفيش رد.*تابة جديدة/);
  await expect(page.getByLabel("اسم المنتج")).toHaveValue("شاي");
});

test("adjusting stock: check first", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto(`/app/products/${await addProduct(shopId)}`);
  await page.getByRole("radio", { name: "Add", exact: true }).check();
  await page.getByRole("radio", { name: "Opening stock" }).check();
  await page.getByLabel("Quantity").fill("7");
  await page.getByLabel("Note (optional)").fill("From the notebook");
  await tapAndLoseAnswer(page, "Save", check);
  await expect(page.getByLabel("Quantity")).toHaveValue("7");
  await expect(page.getByLabel("Note (optional)")).toHaveValue(
    "From the notebook",
  );
});

test("importing a file: the preview can be lost, the import needs a check", async ({
  browser,
}) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/products/import");
  await page.locator("#import-file").setInputFiles({
    name: "products.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name_en,sale_price\nTea,10\nRice,40\n"),
  });
  await tapAndLoseAnswer(page, "Preview", /No answer.*preview again/);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("cell", { name: "Rice" })).toBeVisible();
  await tapAndLoseAnswer(page, "Import 2 products", check);
  await expect(page.getByRole("cell", { name: "Rice" })).toBeVisible();
  expect(await count(`products?select=id&shop_id=eq.${shopId}`)).toBe(2);
});

test("a new contact: saving again can't add them twice", async ({
  browser,
}) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/contacts/new");
  await page.getByLabel("Name").fill("Delta Parts");
  await page.getByLabel("Phone").fill("01001112223");
  await tapAndLoseAnswer(page, "Save", /No answer.*phone is already used/);
  await expect(page.getByLabel("Name")).toHaveValue("Delta Parts");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Phone already used")).toBeVisible();
  expect(await count(`contacts?select=id&shop_id=eq.${shopId}`)).toBe(1);
});

test("editing a contact, then their opening balance", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  const id = await addContact(shopId);
  await page.goto(`/app/contacts/${id}/edit`);
  await page.getByLabel("Name").fill("Hag Mahmoud");
  await tapAndLoseAnswer(page, "Save", again);
  await expect(page.getByLabel("Name")).toHaveValue("Hag Mahmoud");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Hag Mahmoud",
  );

  await page.goto(`/app/contacts/${id}/opening-balance`);
  await page.getByText("They owe you", { exact: true }).click();
  await page.getByLabel("Amount").fill("3200");
  await tapAndLoseAnswer(page, "Save", check);
  await expect(page.getByLabel("Amount")).toHaveValue("3200");
});

test("a note: add and delete", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto(`/app/contacts/${await addContact(shopId)}`);
  await page.getByLabel("New note").fill("Pays on Thursdays");
  await tapAndLoseAnswer(page, "Add note", check);
  await expect(page.getByLabel("New note")).toHaveValue("Pays on Thursdays");
  expect(await count(`contact_notes?select=id&shop_id=eq.${shopId}`)).toBe(1);

  await page.reload();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await tapAndLoseAnswer(page, "Yes, delete", /No answer.*reload/);
});

test("an invite: check first", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/staff");
  const email = `lost-invite-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.getByLabel("Email").fill(email);
  await tapAndLoseAnswer(page, "Send invite", check);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  expect(await count(`invites?select=id&shop_id=eq.${shopId}`)).toBe(1);
});

test("the settings: saving again is fine", async ({ browser }) => {
  const { page } = await ownerPage(browser);
  await page.goto("/app/settings");
  await page.getByLabel("Address").fill("12 Ramses St");
  await tapAndLoseAnswer(page, "Save", again);
  await expect(page.getByLabel("Address")).toHaveValue("12 Ramses St");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();
});

// The boxes' starting text then comes from the first answer, so a lost
// second answer must not throw it away.
test("a contact refused before the page was ready, then a lost answer", async ({
  browser,
}) => {
  const { page } = await ownerPage(browser);
  let ready!: () => void;
  const released = new Promise<void>((resolve) => (ready = resolve));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await released;
    await route.continue().catch(() => {}); // the page that asked is gone
  });
  try {
    await page.goto("/app/contacts/new", { waitUntil: "commit" });
    await page.getByLabel("Name").fill("Delta Parts");
    await page.getByLabel("Phone").fill("01001112223");
    await page.getByText("More details").click();
    await page.getByLabel("Email").fill("not-an-email");
    await page
      .getByRole("button", { name: "Save", exact: true })
      .click({ noWaitAfter: true });
    await expect(page.getByText("This email isn't right")).toBeVisible();
  } finally {
    ready();
  }
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill("delta@example.com");
  await tapAndLoseAnswer(page, "Save", /No answer.*phone is already used/);
  await expect(page.getByLabel("Name")).toHaveValue("Delta Parts");
  await expect(page.getByLabel("Phone")).toHaveValue("01001112223");
  await expect(page.getByLabel("Email")).toHaveValue("delta@example.com");
});
