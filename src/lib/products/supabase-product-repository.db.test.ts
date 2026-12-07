import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll } from "vitest";

import {
  asAdmin,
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
let ahmed: TestUser, mona: TestUser;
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
  [ahmed, mona] = await Promise.all(
    ["ahmed", "mona"].map((n) => createUser(`repo-${run}-${n}@example.com`)),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Repo A ${run}` },
    { name: `Repo B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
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
  await Promise.all([ahmed, mona].filter(Boolean).map((u) => deleteUser(u.id)));
});

productRepositoryContract("supabase", () => ({
  repo: repoFor(ahmed),
  shopId: shopA,
  categoryId: categoryA,
  otherShop: { repo: repoFor(mona), shopId: shopB, categoryId: categoryB },
}));
