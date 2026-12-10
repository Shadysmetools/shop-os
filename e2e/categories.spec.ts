import { devices, expect, test } from "@playwright/test";

import { signUp } from "../src/test/local-supabase";

// T-INV-2 (#16), INV-2: an owner adds categories, picks one for a product,
// and filters the list by it. On a phone-size screen.
// Needs local Supabase (`pnpm db:start`).

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
  devices["Pixel 5"];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

const password = "a-good-password-1";

test("owner adds a category, uses it on a product, and filters by it", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const owner = await signUp(
    `cat-owner-${id}@example.com`,
    { shop_name: `Category Shop ${id}` },
    password,
  );
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  await page.goto("/login");
  await page.getByLabel("Email").fill(owner.user!.email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // From the empty products page to Categories.
  await page.goto("/app/products");
  await page.getByRole("link", { name: "Categories" }).click();
  await expect(page.getByText("No categories yet.")).toBeVisible();

  const name = page.getByLabel("New category");
  const add = page.getByRole("button", { name: "Add category" });
  await name.fill("Chargers");
  await add.click();
  await expect(page.getByText('"Chargers" added.')).toBeVisible();
  await expect(name).toHaveValue(""); // ready for the next one
  await expect(
    page.getByRole("list", { name: "Categories" }).getByText("Chargers"),
  ).toBeVisible();

  // The same name again: an error, and the text stays.
  await name.fill(" Chargers ");
  await add.click();
  await expect(
    page.getByText("You already have a category with this name"),
  ).toBeVisible();
  await expect(name).toHaveValue(" Chargers ");

  // Empty name: checked before sending.
  await name.fill("");
  await add.click();
  await expect(page.getByText("Enter a category name")).toBeVisible();

  // Use it on a new product, then filter the list by it.
  await page.goto("/app/products/new");
  // T-UX-4: the English name and the category are under "More details".
  await page.getByText("More details").click();
  await page
    .getByLabel("Name in English", { exact: true })
    .fill("Fast charger 20W");
  await page.getByLabel("Category").selectOption({ label: "Chargers" });
  await page.getByLabel("Sale price").fill("400");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);

  await page.getByRole("link", { name: "Add product" }).click();
  await page.getByText("More details").click();
  await page.getByLabel("Name in English", { exact: true }).fill("USB-C cable");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);

  await page.getByLabel("Category").selectOption({ label: "Chargers" });
  await page.getByRole("button", { name: "Search" }).click();
  // Phone viewport: one card per product (the table starts at md).
  const cards = page
    .getByRole("list", { name: "Products" })
    .getByRole("listitem");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Fast charger 20W");
});
