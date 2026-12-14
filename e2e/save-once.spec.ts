import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// #171: tapping Save many times quickly saves once. Two ways in:
// - the second tap comes before React knows the first one is being saved;
// - it comes when the answer is back but the form isn't empty yet.
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function ownerPage(browser: Browser) {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Once ${id}`;
  const { user } = await signUp(
    `once-${id}@example.com`,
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

// Two taps with nothing in between: the worst case, every time.
const tapTwice = (page: Page, button: string) =>
  page
    .getByRole("button", { name: button, exact: true })
    .evaluate((element: HTMLButtonElement) => {
      element.click();
      element.click();
    });

// Every request of the taps is answered: a second save would be in by now.
const settled = (page: Page) => page.waitForTimeout(1000);

async function addContact(shopId: string) {
  const contact = await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
  });
  return rowsOf(contact)[0].id as string;
}

test("a note", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto(`/app/contacts/${await addContact(shopId)}`);
  await page.getByLabel("New note").fill("Once");
  await tapTwice(page, "Add note");
  await expect(page.getByLabel("New note")).toHaveValue("");
  await settled(page);
  expect(await count(`contact_notes?select=id&shop_id=eq.${shopId}`)).toBe(1);
  // And the next note still saves, the same text too.
  await page.getByLabel("New note").fill("Once");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(
    page.getByRole("list", { name: "Notes" }).getByRole("listitem"),
  ).toHaveCount(2);
});

test("a note, tapped 25 times while it is being saved", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  const url = `/app/contacts/${await addContact(shopId)}`;
  const add = page.getByRole("button", { name: "Add note" });
  const client = await page.context().newCDPSession(page);
  for (let round = 1; round <= 4; round++) {
    await page.goto(url); // no message yet, so the button doesn't move
    await expect(add).toBeEnabled();
    await page.getByLabel("New note").fill(`Round ${round}`);
    await add.scrollIntoViewIfNeeded();
    const box = (await add.boundingBox())!;
    const taps: Promise<unknown>[] = [];
    for (let i = 0; i < 25; i++) {
      for (const type of ["mousePressed", "mouseReleased"] as const)
        taps.push(
          client.send("Input.dispatchMouseEvent", {
            type,
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
            button: "left",
            clickCount: 1,
          }),
        );
      await page.waitForTimeout(15);
    }
    await Promise.all(taps);
    const saved = () => count(`contact_notes?select=id&shop_id=eq.${shopId}`);
    await expect.poll(saved).toBe(round);
    await settled(page); // a second save would be in by now
    expect(await saved()).toBe(round);
  }
  // The extra taps left "Write the note first". Writing one still saves it.
  await page.getByLabel("New note").fill("After the taps");
  await add.click();
  await expect(
    page.getByRole("list", { name: "Notes" }).getByRole("listitem"),
  ).toHaveCount(5);
});

test("a stock change", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  const [product] = rowsOf(
    await asAdmin("POST", "products", { shop_id: shopId, name_en: "Tea" }),
  );
  await page.goto(`/app/products/${product.id}`);
  const save = async () => {
    await page.getByRole("radio", { name: "Add" }).check();
    await page.getByRole("radio", { name: "Stock count" }).check();
    await page.getByLabel("Quantity").fill("5");
    await tapTwice(page, "Save");
    await expect(page.getByLabel("Quantity")).toHaveValue("");
    await settled(page);
    return count(`stock_movements?select=id&product_id=eq.${product.id}`);
  };
  expect(await save()).toBe(1);
  expect(await save()).toBe(2);
});

test("a new product, also after an error", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: "Other",
    sku: "TAKEN",
  });
  await page.goto("/app/products/new");
  await page.getByLabel("Product name").fill("Rice");
  await page.getByLabel("Sale price").fill("40");
  await page.getByText("More details").click();
  await page.getByLabel("SKU").fill("TAKEN");
  await tapTwice(page, "Save product");
  await expect(page.getByLabel("SKU")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("SKU").fill("");
  await tapTwice(page, "Save product");
  await expect(page).toHaveURL(/\/app\/products$/);
  await settled(page);
  expect(
    await count(`products?select=id&shop_id=eq.${shopId}&name_ar=eq.Rice`),
  ).toBe(1);
});

test("a CSV import", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/products/import");
  await page.getByLabel("2. Choose your CSV file").setInputFiles({
    name: "products.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name_en,sale_price\nTea,10\nRice,40\n", "utf8"),
  });
  await page.getByRole("button", { name: "Preview" }).click();
  await tapTwice(page, "Import 2 products");
  await expect(
    page.getByRole("link", { name: "See my products" }),
  ).toBeVisible();
  await settled(page);
  expect(await count(`products?select=id&shop_id=eq.${shopId}`)).toBe(2);
});

test("an invite (and its email)", async ({ browser }) => {
  const { page, shopId } = await ownerPage(browser);
  await page.goto("/app/staff");
  const email = page.getByLabel("Email");
  await email.fill(`invited-${crypto.randomUUID().slice(0, 8)}@example.com`);
  await page.getByLabel("Role").selectOption("cashier");
  await tapTwice(page, "Send invite");
  await expect(email).toHaveValue("");
  await settled(page);
  expect(await count(`invites?select=id&shop_id=eq.${shopId}`)).toBe(1);
});
