import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import {
  asAdmin,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import {
  contactInput,
  contactRepositoryContract,
} from "./contact-repository.contract";
import { SupabaseContactRepository } from "./supabase-contact-repository";

// The real ContactRepository against the local database, logged in as each
// shop's owner (publishable key + their token, so RLS applies). It must pass
// the same rules as the fake. Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, mona: TestUser, karim: TestUser;
let shopA: string, shopB: string;

const repoFor = (user: TestUser) =>
  new SupabaseContactRepository(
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
      createUser(`contact-repo-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Contact Repo A ${run}` },
    { name: `Contact Repo B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
  ]);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, mona, karim].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

contactRepositoryContract("supabase", () => ({
  repo: repoFor(ahmed),
  shopId: shopA,
  otherShop: { repo: repoFor(mona), shopId: shopB },
}));

it("a cashier adds and edits, but a credit limit or archiving is notAllowed", async () => {
  const cashier = repoFor(karim);
  const made = await cashier.create(shopA, contactInput());
  if (!made.ok) throw new Error(made.error);
  const { id } = made.contact;
  expect((await cashier.update(shopA, id, { name: "New name" })).ok).toBe(true);

  const refused = { ok: false, error: "notAllowed" };
  expect(
    await cashier.create(shopA, contactInput({ creditLimit: 1000 })),
  ).toEqual(refused);
  expect(await cashier.update(shopA, id, { creditLimit: 1000 })).toEqual(
    refused,
  );
  expect(await cashier.archive(shopA, id)).toEqual(refused);
  await repoFor(ahmed).archive(shopA, id);
  expect(await cashier.restore(shopA, id)).toEqual(refused);
});

it("someone outside the shop can't add a contact: throws", async () => {
  await expect(
    repoFor(mona).create(shopA, contactInput()),
  ).rejects.toMatchObject({ code: "42501" });
});
