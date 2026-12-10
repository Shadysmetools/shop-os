import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll } from "vitest";

import {
  asAdmin,
  createUser,
  deleteUser,
  type TestUser,
} from "@/test/local-supabase";

import { stockRepositoryContract } from "./stock-repository.contract";
import { SupabaseStockRepository } from "./supabase-stock-repository";

// The real StockRepository against the local database, logged in as the
// shop's owner (RLS applies). Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser, otherOwner: TestUser;
let shopA: string, shopB: string;
let otherShopProductId: string;

async function addProduct(shopId: string, unit: string) {
  const res = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: `Stock ${run}`,
    unit,
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return (res.body as { id: string }[])[0].id;
}

beforeAll(async () => {
  [owner, otherOwner] = await Promise.all([
    createUser(`stock-repo-${run}@example.com`),
    createUser(`stock-repo-other-${run}@example.com`),
  ]);
  const shops = await asAdmin("POST", "shops", [
    { name: `Stock A ${run}` },
    { name: `Stock B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: owner.id, role: "owner" },
    { shop_id: shopB, user_id: otherOwner.id, role: "owner" },
  ]);
  otherShopProductId = await addProduct(shopB, "piece");
  const opened = await repoFor(otherOwner).change(otherShopProductId, {
    type: "opening",
    qty: 10,
    note: null,
  });
  if (!opened.ok) throw new Error(opened.error);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [owner, otherOwner].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

function repoFor(user: TestUser) {
  return new SupabaseStockRepository(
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

stockRepositoryContract("supabase", () => ({
  repo: repoFor(owner),
  shopId: shopA,
  newProduct: (unit) => addProduct(shopA, unit),
  otherShopProductId,
}));
