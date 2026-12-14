import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// #167: on a slow phone I type and tap Save before the page's scripts are
// here. These forms need them, so Save waits: nothing is sent, nothing I
// typed is lost, nothing ends up in the address. Once ready, Save saves it
// once. The scripts are held back on purpose until the early tap is done.
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function slowPage(browser: Browser) {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Early ${id}`;
  const { user } = await signUp(
    `early-${id}@example.com`,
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
  const login = await context.newPage();
  await login.goto("/login");
  await login.getByLabel("Email").fill(user!.email);
  await login.getByLabel("Password").fill(password);
  await login.getByRole("button", { name: "Log in" }).click();
  await expect(login).toHaveURL(/\/app$/);

  // A new tab whose scripts wait for ready().
  const page = await context.newPage();
  let ready!: () => void;
  const released = new Promise<void>((resolve) => (ready = resolve));
  let held = 0;
  await page.route(
    (url) =>
      url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js"),
    async (route) => {
      held++;
      await released;
      await route.continue();
    },
  );
  return { page, shopId, ready, held: () => held };
}

// A real early tap, and Enter in the box: both try to send the form.
async function tapEarly(page: Page, button: string, box: string) {
  const path = page.url();
  await page
    .getByRole("main")
    .getByRole("button", { name: button, exact: true })
    .click({ force: true });
  await page.getByLabel(box).press("Enter", { noWaitAfter: true });
  await page.waitForTimeout(500); // a reload would happen now
  expect(page.url()).toBe(path);
}

test("add a product", async ({ browser }) => {
  const { page, shopId, ready, held } = await slowPage(browser);
  await page.goto("/app/products/new", { waitUntil: "commit" });
  try {
    await page.getByLabel("Product name").fill("Rice");
    await page.getByLabel("Sale price").fill("40");
    await page.getByLabel("Quantity").fill("7");
    await page.getByText("More details").click();
    await page.getByLabel("Cost price").fill("25");
    expect(held()).toBeGreaterThan(0);
    await tapEarly(page, "Save product", "Sale price");
  } finally {
    ready();
  }
  await expect(page.getByText("Margin: 37.5%")).toBeVisible();
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  const products = rowsOf(
    await asAdmin(
      "GET",
      `products?shop_id=eq.${shopId}&select=name_ar,sale_price,product_costs(cost_price),stock_movements(qty)`,
    ),
  );
  expect(products).toHaveLength(1);
  expect(products[0]).toMatchObject({ name_ar: "Rice", sale_price: 4000 });
  expect(JSON.stringify(products[0])).toContain('"cost_price":2500');
  expect(JSON.stringify(products[0])).toContain('"qty":7');
});

test("add a category", async ({ browser }) => {
  const { page, ready, held } = await slowPage(browser);
  await page.goto("/app/products/categories", { waitUntil: "commit" });
  try {
    await page.getByLabel("New category").fill("Cables");
    expect(held()).toBeGreaterThan(0);
    await tapEarly(page, "Add category", "New category");
  } finally {
    ready();
  }
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("status")).toContainText("Cables");
});

test("adjust stock", async ({ browser }) => {
  const { page, shopId, ready, held } = await slowPage(browser);
  const [product] = rowsOf(
    await asAdmin("POST", "products", { shop_id: shopId, name_en: "Tea" }),
  );
  await page.goto(`/app/products/${product.id}`, { waitUntil: "commit" });
  try {
    await page.getByLabel("Quantity").fill("5");
    await page.getByRole("radio", { name: "Add" }).check();
    expect(held()).toBeGreaterThan(0);
    await tapEarly(page, "Save", "Quantity");
  } finally {
    ready();
  }
  // The direction I picked early still counts: its reasons show.
  await page.getByRole("radio", { name: "Opening stock" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Stock updated.")).toBeVisible();
  const lines = rowsOf(
    await asAdmin(
      "GET",
      `stock_movements?product_id=eq.${product.id}&select=qty,type`,
    ),
  );
  expect(lines).toEqual([{ qty: 5, type: "opening" }]);
});
