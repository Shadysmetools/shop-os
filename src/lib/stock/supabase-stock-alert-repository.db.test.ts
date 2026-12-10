import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll } from "vitest";

import {
  asAdmin,
  createUser,
  deleteUser,
  type TestUser,
} from "@/test/local-supabase";

import { stockAlertRepositoryContract } from "./stock-alert-repository.contract";
import { SupabaseStockAlertRepository } from "./supabase-stock-alert-repository";

// The real StockAlertRepository against the local database, logged in as
// the shop's owner (RLS applies). Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser, otherOwner: TestUser;
let shopA: string, shopB: string;
let otherShopProductId: string;

async function addProduct(shopId: string, minStock: number, nameEn?: string) {
  const res = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: nameEn ?? `Alerts ${run}`,
    min_stock: minStock,
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return (res.body as { id: string }[])[0].id;
}

async function move(shopId: string, productId: string, qty: number) {
  const res = await asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: productId,
    qty,
    type: qty >= 0 ? "purchase" : "sale",
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
}

beforeAll(async () => {
  [owner, otherOwner] = await Promise.all([
    createUser(`alert-repo-${run}@example.com`),
    createUser(`alert-repo-other-${run}@example.com`),
  ]);
  const shops = await asAdmin("POST", "shops", [
    { name: `Alerts A ${run}` },
    { name: `Alerts B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: owner.id, role: "owner" },
    { shop_id: shopB, user_id: otherOwner.id, role: "owner" },
  ]);
  // Shop B's product is low and has an open alert.
  otherShopProductId = await addProduct(shopB, 5);
  await repoFor(otherOwner).sync(otherShopProductId);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [owner, otherOwner].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

function repoFor(user: TestUser) {
  return new SupabaseStockAlertRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );
}

stockAlertRepositoryContract("supabase", () => ({
  repo: repoFor(owner),
  shopId: shopA,
  newProduct: (minStock, nameEn) => addProduct(shopA, minStock, nameEn),
  move: (id, qty) => move(shopA, id, qty),
  setMinStock: async (id, minStock) => {
    const res = await asAdmin("PATCH", `products?id=eq.${id}`, {
      min_stock: minStock,
    });
    if (res.status >= 300) throw new Error(JSON.stringify(res.body));
  },
  archive: async (id) => {
    const res = await asAdmin("PATCH", `products?id=eq.${id}`, {
      is_active: false,
    });
    if (res.status >= 300) throw new Error(JSON.stringify(res.body));
  },
  otherShopProductId,
  otherShopId: shopB,
}));
