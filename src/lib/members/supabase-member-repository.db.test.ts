import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll } from "vitest";

import {
  asAdmin,
  createUser,
  deleteUser,
  type TestUser,
} from "@/test/local-supabase";

import { memberRepositoryContract } from "./member-repository.contract";
import { SupabaseMemberRepository } from "./supabase-member-repository";

// The real MemberRepository against the local database, logged in as each
// user (RLS applies). Needs `pnpm db:start`, then `pnpm test:db`.
//   shop A: Ahmed (only owner), Omar (manager)   shop B: Mona (owner)

const run = crypto.randomUUID().slice(0, 8);
const users: TestUser[] = [];
let ahmed: TestUser, omar: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let myMemberId: string, otherShopMemberId: string;

async function join(shopId: string, user: TestUser, role: string) {
  const res = await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: user.id,
    role,
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return (res.body as { id: string }[])[0].id;
}

async function newUser(label: string, name?: string) {
  const user = await createUser(`${label}-${run}@example.com`, name);
  users.push(user);
  return user;
}

beforeAll(async () => {
  [ahmed, omar, mona] = await Promise.all([
    newUser("members-ahmed", "Ahmed Owner"),
    newUser("members-omar", "Omar Manager"),
    newUser("members-mona", "Mona Other"),
  ]);
  const shops = await asAdmin("POST", "shops", [
    { name: `Members A ${run}` },
    { name: `Members B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  myMemberId = await join(shopA, ahmed, "owner");
  await join(shopA, omar, "manager");
  otherShopMemberId = await join(shopB, mona, "owner");
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(users.map((u) => deleteUser(u.id)));
});

function repoFor(user: TestUser) {
  return new SupabaseMemberRepository(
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

memberRepositoryContract("supabase", () => ({
  repo: repoFor(ahmed),
  shopId: shopA,
  myMemberId,
  addMember: async (role, name) =>
    join(
      shopA,
      await newUser(`members-${role}-${crypto.randomUUID().slice(0, 4)}`, name),
      role,
    ),
  managerRepo: repoFor(omar),
  otherShopMemberId,
  otherShopOwnerRepo: repoFor(mona),
}));
