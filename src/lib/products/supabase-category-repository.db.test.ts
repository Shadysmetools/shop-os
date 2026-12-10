import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll } from "vitest";

import {
  asAdmin,
  createUser,
  deleteUser,
  type TestUser,
} from "@/test/local-supabase";

import { categoryRepositoryContract } from "./category-repository.contract";
import { SupabaseCategoryRepository } from "./supabase-category-repository";

// The real CategoryRepository against the local database, logged in as the
// shop's owner (RLS applies). Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser, otherOwner: TestUser;
let shopA: string, shopB: string;

beforeAll(async () => {
  [owner, otherOwner] = await Promise.all([
    createUser(`cat-${run}@example.com`),
    createUser(`cat-other-${run}@example.com`),
  ]);
  const shops = await asAdmin("POST", "shops", [
    { name: `Cat A ${run}` },
    { name: `Cat B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: owner.id, role: "owner" },
    { shop_id: shopB, user_id: otherOwner.id, role: "owner" },
  ]);
  await asAdmin("POST", "categories", [
    { shop_id: shopA, name: "Chargers" },
    { shop_id: shopA, name: "Cables" },
    { shop_id: shopB, name: "Lipstick" },
  ]);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [owner, otherOwner].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

const repoFor = (user: TestUser) =>
  new SupabaseCategoryRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );

categoryRepositoryContract("supabase", () => ({
  repo: repoFor(owner),
  shopId: shopA,
  names: ["Chargers", "Cables"],
  otherShop: { repo: repoFor(otherOwner), shopId: shopB, names: ["Lipstick"] },
}));
