import { expect, type Page } from "@playwright/test";

import {
  asAdmin,
  asUser,
  rowsOf,
  signUp,
  type TestUser,
} from "../src/test/local-supabase";

// A shop with products, sales and staff, for the report tests (T-REP-2,
// T-REP-3, T-REP-4). Needs local Supabase.

export const password = "a-good-password-1";

export async function logIn(page: Page, email: string) {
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
}

/** A new shop with its owner, and `products` with a price, cost and stock. */
export async function newShop(
  products: { name: string; price: number; cost: number }[],
) {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Dashboard ${id}`;
  const owner = (
    await signUp(
      `dash-owner-${id}@example.com`,
      { shop_name: shopName, full_name: "Ahmed Salem" },
      password,
    )
  ).user!;
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
  const ids: string[] = [];
  for (const p of products) {
    const [row] = rowsOf(
      await asAdmin("POST", "products", {
        shop_id: shopId,
        name_en: p.name,
        name_ar: `${p.name} ع`,
        sale_price: p.price,
      }),
    );
    ids.push(row.id as string);
    await asAdmin("PATCH", `product_costs?product_id=eq.${row.id}`, {
      cost_price: p.cost,
    });
    await asAdmin("POST", "stock_movements", {
      shop_id: shopId,
      product_id: row.id,
      type: "opening",
      qty: 50,
    });
  }
  return { id, shopId, owner, ids };
}

export async function sell(
  user: TestUser,
  shopId: string,
  productId: string,
  qty: number,
  total: number,
) {
  const res = await asUser(user, "POST", "rpc/quick_sale", {
    p_shop_id: shopId,
    p_id: crypto.randomUUID(),
    p_lines: [{ product_id: productId, qty }],
    p_total: total,
  });
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
}

/** A cashier in the shop. */
export async function addCashier(shop: { id: string; shopId: string }) {
  const user = (await signUp(`cashier-${shop.id}@example.com`, {}, password))
    .user!;
  await asAdmin("POST", "shop_members", {
    shop_id: shop.shopId,
    user_id: user.id,
    role: "cashier",
  });
  return user;
}
