import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  type TestUser,
} from "@/test/local-supabase";

// T-UX-2 (#111): shop_home_summary and stock_on_hand_many, called through
// the API like a real user. Shop A: Ahmed (owner), Hoda (manager), Karim
// (cashier). Shop B: Mona (owner). Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let low: string, fine: string, nothing: string, archived: string;

async function addProduct(shopId: string, fields: Record<string, unknown>) {
  const { cost_price, ...product } = fields;
  const res = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: `Home ${run}`,
    ...product,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = (res.body as { id: string }[])[0].id;
  // The cost lives in product_costs (T-INV-8); a trigger made its row.
  if (cost_price !== undefined)
    await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, { cost_price });
  return id;
}
const move = (shopId: string, productId: string, qty: number) =>
  asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: productId,
    type: "opening",
    qty,
  });

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["ahmed", "hoda", "karim", "mona"].map((n) =>
      createUser(`home-${n}-${run}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Home A ${run}` },
    { name: `Home B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  // low: 2 on hand, min 5, cost 10.00 -> 2000. fine: 10 on hand, cost 3.00
  // -> 3000. nothing: no movements. archived: stock but hidden from counts.
  low = await addProduct(shopA, { cost_price: 1000, min_stock: 5 });
  fine = await addProduct(shopA, { cost_price: 300, min_stock: 5 });
  nothing = await addProduct(shopA, { cost_price: 500, min_stock: 0 });
  archived = await addProduct(shopA, { cost_price: 999, is_active: false });
  await move(shopA, low, 2);
  await move(shopA, fine, 10);
  await move(shopA, archived, 4);
  const other = await addProduct(shopB, { cost_price: 100, min_stock: 1 });
  await move(shopB, other, 1);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

const summary = async (user: TestUser, shopId: string) => {
  const res = await asUser(user, "POST", "rpc/shop_home_summary", {
    p_shop_id: shopId,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as Record<string, unknown>[])[0];
};

describe("shop_home_summary", () => {
  it("owner and manager: counts and the stock value at cost (archived left out)", async () => {
    for (const user of [ahmed, hoda])
      expect(await summary(user, shopA)).toEqual({
        product_count: 3,
        low_stock_count: 1,
        stock_value: 2 * 1000 + 10 * 300,
      });
  });

  it("a cashier gets the counts but no stock value", async () => {
    expect(await summary(karim, shopA)).toEqual({
      product_count: 3,
      low_stock_count: 1,
      stock_value: null,
    });
  });

  it("another shop's id gives zeros and no value, never its numbers", async () => {
    expect(await summary(mona, shopA)).toEqual({
      product_count: 0,
      low_stock_count: 0,
      stock_value: null,
    });
  });
});

describe("stock_on_hand_many", () => {
  const call = (user: TestUser, shopId: string, ids: string[]) =>
    asUser(user, "POST", "rpc/stock_on_hand_many", {
      p_shop_id: shopId,
      p_product_ids: ids,
    });

  it("one row per product of the shop, 0 without movements", async () => {
    const res = await call(karim, shopA, [low, fine, nothing]);
    const byId = new Map(
      (res.body as { product_id: string; on_hand: number }[]).map((r) => [
        r.product_id,
        Number(r.on_hand),
      ]),
    );
    expect(Object.fromEntries(byId)).toEqual({
      [low]: 2,
      [fine]: 10,
      [nothing]: 0,
    });
  });

  it("returns nothing for another shop's products", async () => {
    const res = await call(mona, shopA, [low, fine]);
    expect(res.body).toEqual([]);
  });
});
