import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { normalizeSearch, normalizeSearchExamples } from "./normalize-search";
import { SupabaseProductRepository } from "./supabase-product-repository";

// T-INV-9 against the local database: the SQL normalize_search gives the
// same answers as normalizeSearch() in TypeScript (the search sends the
// TypeScript one, the products.search_text column uses the SQL one), and a
// search in a shop of 500 products answers in under a second.
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser;
let shopId: string;

beforeAll(async () => {
  owner = await createUser(`search-${run}@example.com`);
  [{ id: shopId }] = rowsOf(
    await asAdmin("POST", "shops", { name: `Search ${run}` }),
  ) as { id: string }[];
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: owner.id,
    role: "owner",
  });
});

afterAll(async () => {
  if (shopId) await asAdmin("DELETE", `shops?id=eq.${shopId}`);
  if (owner) await deleteUser(owner.id);
});

describe("normalize_search (SQL) = normalizeSearch (TypeScript)", () => {
  it.each(normalizeSearchExamples)("%j", async (text) => {
    const sql = await asAdmin("POST", "rpc/normalize_search", {
      p_text: text,
    });
    expect(sql.body).toBe(normalizeSearch(text));
  });

  it("search_text is the product's names, SKU and barcode, normalised", async () => {
    const [product] = rowsOf(
      await asAdmin("POST", "products", {
        shop_id: shopId,
        name_ar: "شاحن أيفون",
        name_en: "iPhone Charger",
        sku: "CHG-IP",
        sale_price: 100,
      }),
    );
    const [row] = rowsOf(
      await asAdmin("GET", `products?select=search_text&id=eq.${product.id}`),
    );
    expect(row.search_text).toBe(
      normalizeSearch("شاحن أيفون iPhone Charger CHG-IP "),
    );
    await asAdmin("DELETE", `products?id=eq.${product.id}`);
  });
});

describe("a shop with 500 products", () => {
  it("search answers in under 1 second", async () => {
    const made = await asAdmin(
      "POST",
      "products",
      Array.from({ length: 500 }, (_, n) => ({
        shop_id: shopId,
        name_ar: n === 250 ? "شاحن أيفون أصلي" : `منتج رقم ${n}`,
        name_en: `Product ${n}`,
        sku: `SKU-${run}-${n}`,
        barcode: null,
        sale_price: 100 + n,
      })),
    );
    expect(made.status).toBe(201);

    const repo = new SupabaseProductRepository(
      createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
          global: { headers: { Authorization: `Bearer ${owner.token}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      ),
    );
    const search = (query: string) =>
      repo.search(shopId, { query, page: 1, pageSize: 25 });
    await search("warm-up"); // the first call opens the connection

    const started = performance.now();
    const found = await search("شاحن ايفون");
    const product = await search("product 49");
    const took = performance.now() - started;

    expect(found.items.map((p) => p.nameAr)).toEqual(["شاحن أيفون أصلي"]);
    expect(product.total).toBe(11); // 49 and 490-499
    expect(took).toBeLessThan(1000);
  });
});
