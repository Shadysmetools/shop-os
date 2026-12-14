import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-CON-4 (#25): the balance, the statement and the opening balance on a
// contact's page. Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function makeShop(contact: Record<string, unknown> = {}) {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Balance ${id}`;
  const owner = await signUp(
    `balance-owner-${id}@example.com`,
    { shop_name: name, full_name: "Ahmed Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const cashier = await signUp(`balance-c-${id}@example.com`, {}, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const added = await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
    ...contact,
  });
  expect(added.status, JSON.stringify(added.body)).toBe(201);
  return {
    shopId,
    contactId: rowsOf(added)[0].id as string,
    owner: owner.user!.email,
    cashier: cashier.user!.email,
  };
}

async function logIn(
  browser: Browser,
  email: string,
  locale: "ar" | "en" = "en",
  options: Parameters<Browser["newContext"]>[0] = {},
) {
  const page = await (await browser.newContext(options)).newPage();
  const setLocale = (value: string) =>
    page.context().addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await setLocale(locale);
  return page;
}

// Invoices and payments come with SAL-4: added by hand here.
const addLine = (
  shop: { shopId: string; contactId: string },
  entry_type: string,
  amount: number,
) =>
  asAdmin("POST", "contact_ledger?select=id", {
    shop_id: shop.shopId,
    contact_id: shop.contactId,
    entry_type,
    amount,
  });

const balance = (page: Page) => page.getByRole("region", { name: "Balance" });
const lines = (page: Page) =>
  page.getByRole("list", { name: "Statement" }).getByRole("listitem");

test("the owner sets an opening balance, fixes it, and sees every line", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.goto(`/app/contacts/${shop.contactId}`);
  await expect(balance(page)).toContainText("Nothing owed");
  await expect(page.getByText("No entries yet.")).toBeVisible();

  // A customer: "They owe you" is already picked. One 0 too many.
  await page.getByRole("link", { name: "Set opening balance" }).click();
  await expect(page.getByLabel("They owe you")).toBeChecked();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter an amount, or 0")).toBeVisible();
  await page.getByLabel("Amount").fill("32000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(balance(page)).toContainText(/They owe you\s*EGP\s32,000\.00/);

  // The right amount: the box shows the old one first.
  await page.getByRole("link", { name: "Fix opening balance" }).click();
  await expect(page.getByLabel("Amount")).toHaveValue("32000.00");
  await page.getByLabel("Amount").fill("3200");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(balance(page)).toContainText(/They owe you\s*EGP\s3,200\.00/);
  await expect(lines(page)).toHaveCount(2);
  await expect(lines(page).first()).toContainText(/-EGP\s28,800\.00/);
  await expect(lines(page).first()).toContainText("Ahmed Samy");

  // What SAL-4 will write: he pays 5,000, so now we owe him.
  await addLine(shop, "payment", -500000);
  await page.reload();
  await expect(balance(page)).toContainText(/You owe them\s*EGP\s1,800\.00/);
  await expect(lines(page).first()).toContainText("Payment received");
});

test("a page left open can't undo someone else's fix", async ({ browser }) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  const path = `/app/contacts/${shop.contactId}/opening-balance`;
  const other = await page.context().newPage();
  await other.goto(path);
  await page.goto(path);
  await page.getByLabel("Amount").fill("3200");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(balance(page)).toContainText(/EGP\s3,200\.00/);

  await other.getByLabel("Amount").fill("32000");
  await other.getByRole("button", { name: "Save" }).click();
  await expect(other.getByText(/changed this opening balance/)).toBeVisible();
  await expect(other.getByLabel("Amount")).toHaveValue("32000");
  await other.reload();
  await expect(other.getByLabel("Amount")).toHaveValue("3200.00");
});

test("a supplier starts as 'You owe them'", async ({ browser }) => {
  const shop = await makeShop({ type: "supplier" });
  const page = await logIn(browser, shop.owner);
  await page.goto(`/app/contacts/${shop.contactId}/opening-balance`);
  await expect(page.getByLabel("You owe them")).toBeChecked();
  await page.getByLabel("Amount").fill("1500");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(balance(page)).toContainText(/You owe them\s*EGP\s1,500\.00/);
});

test("a cashier on a phone sees the balance and the limit warning, but can't set it", async ({
  browser,
}) => {
  const shop = await makeShop({ credit_limit: 100000 });
  await addLine(shop, "invoice", 150000);
  const page = await logIn(browser, shop.cashier, "ar", {
    viewport: { width: 390, height: 844 },
  });
  await page.goto(`/app/contacts/${shop.contactId}`);
  await expect(
    page.getByRole("region", { name: "الحساب", exact: true }),
  ).toContainText("1,500.00");
  await expect(page.getByText(/عدّى الحد الأقصى بـ.*500\.00/)).toBeVisible();
  await expect(page.getByRole("link", { name: /رصيد أول المدة/ })).toHaveCount(
    0,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.goto(`/app/contacts/${shop.contactId}/opening-balance`);
  await expect(page.getByRole("heading", { name: "مش مسموحلك" })).toBeVisible();
  await expect(page.locator('input[name="amount"]')).toHaveCount(0);
});

test("Save works before the page is ready, and keeps what I typed", async ({
  browser,
}) => {
  const shop = await makeShop({ type: "both" });
  const page = await logIn(browser, shop.owner, "en", {
    javaScriptEnabled: false,
  });
  await page.goto(`/app/contacts/${shop.contactId}/opening-balance`);
  await page.getByLabel("Amount").fill("250");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Choose who owes who")).toBeVisible();
  await expect(page.getByLabel("Amount")).toHaveValue("250");
  await page.getByLabel("They owe you").check({ force: true });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(balance(page)).toContainText(/They owe you\s*EGP\s250\.00/);
});

test("another shop's contact has no opening balance page", async ({
  browser,
}) => {
  const mine = await makeShop();
  const other = await makeShop();
  const page = await logIn(browser, mine.owner);
  await page.goto(`/app/contacts/${other.contactId}/opening-balance`);
  await expect(page.getByText("This page could not be found")).toBeVisible();
});

// PRD 03, CON-3: the list, and only those who owe, the biggest first.
test("the list shows balances; 'Who owes me' shows who owes, the biggest first", async ({
  browser,
}) => {
  const shop = await makeShop();
  const others = rowsOf(
    await asAdmin(
      "POST",
      "contacts",
      ["Customer Big", "Supplier Nile", "Customer Zero"].map((name, n) => ({
        shop_id: shop.shopId,
        name,
        phone: `+20100000001${n}`,
        type: name.startsWith("Supplier") ? "supplier" : "customer",
      })),
    ),
  );
  const idOf = (name: string) =>
    others.find((c) => c.name === name)!.id as string;
  await addLine(shop, "invoice", 50000);
  await addLine(shop, "payment", -20000);
  const line = (name: string, type: string, amount: number) =>
    addLine({ ...shop, contactId: idOf(name) }, type, amount);
  await line("Customer Big", "invoice", 450000);
  await line("Supplier Nile", "bill", -150000);

  const page = await logIn(browser, shop.owner);
  await page.goto("/app/contacts");
  const row = (name: string) =>
    page.getByRole("main").getByRole("listitem").filter({ hasText: name });
  await expect(row("Ustaz Mahmoud")).toContainText(/Owes you\s*EGP\s300\.00/);
  await expect(row("Supplier Nile")).toContainText(/You owe\s*EGP\s1,500\.00/);
  await expect(row("Customer Zero")).not.toContainText("EGP");

  await page.getByRole("link", { name: "Who owes me" }).click();
  await expect(page).toHaveURL(/\/app\/contacts\?type=owing$/);
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Customer Big");
  await expect(rows.nth(1)).toContainText("Ustaz Mahmoud");

  // Search stays in the tab.
  await page.getByRole("searchbox").fill("mahm");
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/type=owing&q=mahm$/);
  // A contact I have, who owes nothing: not "nobody matches this name".
  await page.getByRole("searchbox").fill("zero");
  await expect(
    page.getByText("Nobody with this name or number owes you money."),
  ).toBeVisible();

  // An old link past the end: the last page of the same tab.
  await page.goto("/app/contacts?type=owing&page=9");
  await expect(page).toHaveURL(/\/app\/contacts\?type=owing$/);
  await expect(rows).toHaveCount(2);
});

test("nobody owes: the tab says so", async ({ browser }) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.goto("/app/contacts?type=owing");
  await expect(page.getByText("Nobody owes you money.")).toBeVisible();
});
