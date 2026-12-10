import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  type TestUser,
} from "@/test/local-supabase";

import { productRepositoryContract } from "./product-repository.contract";
import { SupabaseProductRepository } from "./supabase-product-repository";

// The real ProductRepository against the local database, logged in as each
// shop's owner (publishable key + their token, so RLS applies). It must pass
// the same rules as the fake. Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, mona: TestUser, karim: TestUser;
let shopA: string, shopB: string, categoryA: string, categoryB: string;

const repoFor = (user: TestUser) =>
  new SupabaseProductRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );

beforeAll(async () => {
  [ahmed, mona, karim] = await Promise.all(
    ["ahmed", "mona", "karim"].map((n) =>
      createUser(`repo-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Repo A ${run}` },
    { name: `Repo B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
  ]);
  const categories = await asAdmin("POST", "categories", [
    { shop_id: shopA, name: "Cases" },
    { shop_id: shopB, name: "Lipstick" },
  ]);
  [categoryA, categoryB] = (categories.body as { id: string }[]).map(
    (c) => c.id,
  );
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, mona, karim].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

productRepositoryContract("supabase", () => ({
  repo: repoFor(ahmed),
  shopId: shopA,
  categoryId: categoryA,
  otherShop: { repo: repoFor(mona), shopId: shopB, categoryId: categoryB },
  onHand: async (productId) =>
    Number(
      (
        await asUser(ahmed, "POST", "rpc/stock_on_hand", {
          p_product_id: productId,
        })
      ).body,
    ),
}));

// T-INV-8: a cashier still lists and opens products with their prices, but
// the cost comes back as null.
describe("supabase: a cashier never gets the cost", () => {
  it("list, search and get show products and sale prices, costPrice is null", async () => {
    const created = await repoFor(ahmed).create(shopA, {
      nameAr: null,
      nameEn: `Cashier view ${run}`,
      sku: null,
      barcode: null,
      categoryId: null,
      unit: "piece",
      costPrice: 31337,
      salePrice: 5000,
      minStock: 0,
    });
    if (!created.ok) throw new Error(created.error);
    const cashier = repoFor(karim);

    const mine = (await cashier.list(shopA)).find(
      (p) => p.id === created.product.id,
    );
    expect(mine).toMatchObject({ salePrice: 5000, costPrice: null });
    const page = await cashier.search(shopA, {
      query: `Cashier view ${run}`,
      page: 1,
      pageSize: 10,
    });
    expect(page.items[0]).toMatchObject({ salePrice: 5000, costPrice: null });
    expect(await cashier.get(shopA, created.product.id)).toMatchObject({
      costPrice: null,
    });
    // The owner still sees it.
    expect(
      (await repoFor(ahmed).get(shopA, created.product.id))?.costPrice,
    ).toBe(31337);
  });
});

// Issue #16: "Given 500 products, search by name, SKU or barcode answers in
// under 1 second".
describe("search with 500 products", () => {
  it("answers in under 1 second", async () => {
    await asAdmin(
      "POST",
      "products",
      Array.from({ length: 500 }, (_, n) => ({
        shop_id: shopA,
        name_en: `Bulk ${run} ${n}`,
        sku: `BULK-${run}-${n}`,
        barcode: `9${run}${n}`,
      })),
    );
    const repo = repoFor(ahmed);
    for (const query of [`Bulk ${run} 42`, `BULK-${run}-499`, `9${run}7`]) {
      const started = performance.now();
      const found = await repo.search(shopA, { query, page: 1, pageSize: 25 });
      expect(performance.now() - started).toBeLessThan(1000);
      expect(found.total).toBeGreaterThan(0);
    }
  });
});
