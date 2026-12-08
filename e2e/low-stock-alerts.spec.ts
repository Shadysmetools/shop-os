import { expect, test } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-INV-4 (#18), part 1: the real forms publish events, and the low-stock
// listener opens and closes alerts in the database. (The page that shows
// them comes in part 2.) Needs local Supabase.

const password = "a-good-password-1";

test("a stock change and a min-stock edit open and close the alert", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Alerts Shop ${id}`;
  const owner = await signUp(
    `alerts-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Alerts" },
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
      name_en: "Charger 20W",
      min_stock: 5,
    }),
  );
  await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: product.id,
    type: "opening",
    qty: 6,
  });
  const openAlerts = async () =>
    rowsOf(
      await asAdmin(
        "GET",
        `stock_alerts?select=level,min_stock&resolved_at=is.null&product_id=eq.${product.id}`,
      ),
    );

  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  await page.goto("/login");
  await page.getByLabel("Email").fill(owner.user!.email!);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // 6 on hand, min 5: not low. Damaged 2 → 4: one alert.
  expect(await openAlerts()).toEqual([]);
  await page.goto(`/app/products/${product.id}`);
  await page.getByLabel("Reason").selectOption("damaged");
  await page.getByLabel("Quantity").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Stock updated.");
  await expect.poll(openAlerts).toEqual([{ level: 4, min_stock: 5 }]);

  // Min stock lowered to 3 on the product form: no longer low, closed.
  await page.getByRole("link", { name: "Edit product" }).click();
  await page.getByLabel("Minimum stock").fill("3");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page).toHaveURL(/\/app\/products$/);
  expect(await openAlerts()).toEqual([]);
});
