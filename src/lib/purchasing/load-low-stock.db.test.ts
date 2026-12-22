import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { loadLowStock } from "./load-low-stock";
import { lowStockOrders } from "./low-stock-orders";

// T-PUR-1: the low products for "Create purchase order", with their
// supplier, last cost and AVAILABLE stock (on hand − reserved, PRD 05).
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser;
let shop: string, cream: string, soap: string, nile: string;

async function insert(table: string, row: object) {
  const res = await asAdmin("POST", table, row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res);
}
const sync = (id: string) =>
  asUser(ahmed, "POST", "rpc/sync_stock_alert", { p_product_id: id });
const client = () =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${ahmed.token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );

beforeAll(async () => {
  ahmed = await createUser(`lowpo-${run}-ahmed@example.com`);
  shop = (await insert("shops", { name: `Low PO ${run}` }))[0].id as string;
  await insert("shop_members", {
    shop_id: shop,
    user_id: ahmed.id,
    role: "owner",
  });
  const contact = async (name: string) =>
    (
      await insert("contacts", {
        shop_id: shop,
        type: "supplier",
        name,
        phone: `+2011${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
      })
    )[0].id as string;
  nile = await contact("Nile");
  const old = await contact("Old");
  cream = (
    await insert("products", {
      shop_id: shop,
      name_en: "Cream",
      min_stock: 5,
      default_supplier_id: nile,
    })
  )[0].id as string;
  soap = (
    await insert("products", {
      shop_id: shop,
      name_en: "Soap",
      min_stock: 2,
      default_supplier_id: old,
    })
  )[0].id as string;
  await asAdmin("PATCH", `contacts?id=eq.${old}`, { is_active: false });
  await asAdmin("PATCH", `product_costs?product_id=eq.${cream}`, {
    cost_price: 2500,
  });
  // Cream: 5 on hand (low: min 5), 4 of them held by a confirmed order.
  await insert("stock_movements", {
    shop_id: shop,
    product_id: cream,
    qty: 5,
    type: "opening",
  });
  const order = await insert("sales_documents", {
    shop_id: shop,
    type: "order",
    number: "SO-0001",
    status: "confirmed",
    total: 0,
  });
  await insert("stock_reservations", {
    shop_id: shop,
    order_id: order[0].id,
    product_id: cream,
    qty: 4,
  });
  for (const id of [cream, soap]) await sync(id);
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=eq.${shop}`);
  if (ahmed) await deleteUser(ahmed.id);
});

it("orders up to twice the min stock from what is available, not on hand", async () => {
  const { items } = await loadLowStock(client(), shop, "en");
  const orders = lowStockOrders(items);
  const fromNile = orders.find((o) => o.supplier?.id === nile)!;
  expect(fromNile.lines).toEqual([
    { productId: cream, name: "Cream", unit: "piece", qty: 9, cost: 2500 },
  ]); // 5 × 2 − (5 − 4)
});

it("a supplier archived since it was picked counts as none", async () => {
  const { items } = await loadLowStock(client(), shop, "en");
  expect(items.find((i) => i.productId === soap)?.supplier).toBeNull();
});

it("works with hundreds of low products", async () => {
  const many = await insert(
    "products",
    Array.from({ length: 400 }, (_, i) => ({
      shop_id: shop,
      name_en: `Bulk ${i}`,
      min_stock: 1,
      default_supplier_id: nile,
    })),
  );
  for (let i = 0; i < many.length; i += 50)
    await Promise.all(many.slice(i, i + 50).map((p) => sync(p.id as string)));
  const { items } = await loadLowStock(client(), shop, "en");
  expect(items).toHaveLength(402);
  expect(items.filter((i) => i.supplier?.id === nile)).toHaveLength(401);
}, 60_000);
