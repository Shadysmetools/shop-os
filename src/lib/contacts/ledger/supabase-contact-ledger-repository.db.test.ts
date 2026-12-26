import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { contactLedgerContract } from "./contact-ledger-repository.contract";
import { SupabaseContactLedgerRepository } from "./supabase-contact-ledger-repository";

// T-CON-4: the contact ledger in the database: the shared rules (as the
// owner), then who may do what, called the way a hostile user could.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)   shop B: Mona
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string, monasContact: string;
let phones = 10000000;

async function newContact(
  shopId: string,
  name = `Ledger ${run}`,
  type = "customer",
) {
  const res = await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name,
    type,
    phone: `+2010${phones++}`,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}

// What SAL and PUR tickets will do through their own database functions.
async function addEntry(contactId: string, type: string, amount: number) {
  const res = await asAdmin("POST", "contact_ledger?select=id", {
    shop_id: shopA,
    contact_id: contactId,
    entry_type: type,
    amount,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

const repoFor = (user: TestUser) =>
  new SupabaseContactLedgerRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );

const open = (user: TestUser | null, shopId: string, id: string, n = 1000) =>
  asUser(user, "POST", "rpc/set_contact_opening_balance", {
    p_shop_id: shopId,
    p_contact_id: id,
    p_amount: n,
    p_seen: null,
  });

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all([
    createUser(`ledger-${run}-ahmed@example.com`, "Ahmed Samy"),
    createUser(`ledger-${run}-hoda@example.com`, "Hoda Adel"),
    createUser(`ledger-${run}-karim@example.com`, "Karim Nabil"),
    createUser(`ledger-${run}-mona@example.com`, "Mona Fathy"),
  ]);
  const shops = await asAdmin("POST", "shops", [
    { name: `Ledger A ${run}` },
    { name: `Ledger B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  monasContact = await newContact(shopB);
  expect((await open(mona, shopB, monasContact)).status).toBe(204);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

contactLedgerContract("supabase", () => ({
  repo: repoFor(ahmed),
  shopId: shopA,
  newContact: (name, type) => newContact(shopA, name, type),
  addEntry,
  otherShopContactId: monasContact,
}));

describe("contact_ledger: who may do what", () => {
  it("a manager may set the opening balance; a cashier and a stranger may not", async () => {
    const id = await newContact(shopA);
    expect((await open(hoda, shopA, id)).status).toBe(204);
    expect((await open(karim, shopA, id, 5)).status).toBe(403);
    expect((await open(mona, shopA, id, 5)).status).toBe(404);
    expect((await open(null, shopA, id, 5)).status).toBe(401);
    // Mona's own shop, my contact: no mixing shops.
    expect((await open(mona, shopB, id, 5)).status).toBe(404);
    expect(await repoFor(ahmed).balance(shopA, id)).toEqual({
      balance: 1000,
      opening: 1000,
    });
  });

  it("append only: nobody adds, changes or deletes a line directly", async () => {
    const id = await newContact(shopA);
    await open(ahmed, shopA, id);
    const line = { shop_id: shopA, contact_id: id, entry_type: "payment" };
    for (const user of [ahmed, hoda, karim, mona]) {
      const path = `contact_ledger?contact_id=eq.${id}`;
      const tries = [
        await asUser(user, "POST", "contact_ledger", { ...line, amount: -1 }),
        await asUser(user, "PATCH", path, { amount: 1 }),
        await asUser(user, "DELETE", path),
      ];
      expect(tries.map((r) => r.status)).toEqual([403, 403, 403]);
    }
    expect((await repoFor(ahmed).balance(shopA, id)).balance).toBe(1000);
  });

  it("another shop sees no line, balance or statement", async () => {
    const id = await newContact(shopA);
    await open(ahmed, shopA, id);
    const lines = (user: TestUser) =>
      asUser(user, "GET", `contact_ledger?select=id&contact_id=eq.${id}`);
    expect(rowsOf(await lines(ahmed))).toHaveLength(1);
    expect((await lines(mona)).body).toEqual([]);
    const balances = `contact_balances?contact_id=eq.${id}`;
    expect(rowsOf(await asUser(ahmed, "GET", balances))).toHaveLength(1);
    expect((await asUser(mona, "GET", balances)).body).toEqual([]);
    expect((await asUser(null, "GET", balances)).status).toBe(401);
    expect(await repoFor(mona).statement(shopA, id)).toEqual([]);
    const page = { page: 1, pageSize: 100 };
    expect((await repoFor(karim).owing(shopA, page)).total).toBeGreaterThan(0);
    expect((await repoFor(mona).owing(shopA, page)).total).toBe(0);
    // "Suppliers I owe" (T-PUR-4): owner and manager only.
    expect((await repoFor(hoda).owed(shopA, page)).total).toBeGreaterThan(0);
    expect((await repoFor(karim).owed(shopA, page)).total).toBe(0);
    expect((await repoFor(mona).owed(shopA, page)).total).toBe(0);
    for (const list of ["contacts_owing", "suppliers_owed"]) {
      const nobody = await asUser(null, "POST", `rpc/${list}`, {
        p_shop_id: shopA,
        p_pattern: "%",
      });
      expect(nobody.status, list).toBe(401);
    }
  });

  it("a cashier sees the balance and first names only; the owner, names and emails", async () => {
    const id = await newContact(shopA);
    await open(ahmed, shopA, id);
    expect((await repoFor(karim).balance(shopA, id)).balance).toBe(1000);
    expect((await repoFor(karim).statement(shopA, id))[0]).toMatchObject({
      userName: "Ahmed",
      userEmail: null,
    });
    expect((await repoFor(hoda).statement(shopA, id))[0]).toMatchObject({
      userName: "Ahmed Samy",
      userEmail: ahmed.email,
      userDeleted: false,
    });
    // Nor by reading the table.
    const direct = await asUser(
      karim,
      "GET",
      "contact_ledger?select=created_by_name",
    );
    expect(direct.status).toBe(403);
  });

  it("the name stays after the account is deleted", async () => {
    const left = await createUser(`ledger-${run}-left@example.com`, "Nour Ali");
    await asAdmin("POST", "shop_members", {
      shop_id: shopA,
      user_id: left.id,
      role: "manager",
    });
    const id = await newContact(shopA);
    expect((await open(left, shopA, id)).status).toBe(204);
    await deleteUser(left.id);
    expect((await repoFor(ahmed).statement(shopA, id))[0]).toMatchObject({
      amount: 1000,
      userName: "Nour Ali",
      userEmail: null,
      userDeleted: true,
    });
  });

  it("two people set it at the same moment: the first one wins, never the sum", async () => {
    const id = await newContact(shopA);
    await Promise.all(
      [1000, 2000, 1000, 2000].map((n, i) =>
        open(i % 2 ? hoda : ahmed, shopA, id, n),
      ),
    );
    const { balance, opening } = await repoFor(ahmed).balance(shopA, id);
    expect([1000, 2000]).toContain(balance);
    expect(opening).toBe(balance);
  });

  it("lines saved together keep their order, and say what caused them", async () => {
    const id = await newContact(shopA);
    const invoice = crypto.randomUUID();
    const line = {
      shop_id: shopA,
      contact_id: id,
      entry_type: "invoice",
      ref_type: "invoice",
      ref_id: invoice,
    };
    // One request = one transaction = the same created_at.
    const saved = await asAdmin(
      "POST",
      "contact_ledger?select=id",
      [1, 2, 3, 4, 5, 6].map((amount) => ({ ...line, amount })),
    );
    expect(saved.status).toBe(201);
    const entries = await repoFor(ahmed).statement(shopA, id);
    expect(entries.map((e) => e.amount)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(entries[0].ref).toEqual({ type: "invoice", id: invoice });
    // So big that JavaScript could no longer add it up exactly: refused.
    const huge = { ...line, amount: 2_000_000_000_001 };
    expect((await asAdmin("POST", "contact_ledger", huge)).status).toBe(400);
  });

  it("who owes me: not the archived ones; the same debt keeps its page", async () => {
    const name = `Same ${run}`;
    const ids = [];
    for (let n = 0; n < 4; n++) ids.push(await newContact(shopA, name));
    for (const id of ids) await addEntry(id, "invoice", 500);
    await asAdmin("PATCH", `contacts?id=eq.${ids.pop()}`, { is_active: false });
    const pages = await Promise.all(
      [1, 2, 3].map((page) =>
        repoFor(ahmed).owing(shopA, { query: name, page, pageSize: 1 }),
      ),
    );
    expect(pages.map((p) => p.total)).toEqual([3, 3, 3]);
    expect(pages.map((p) => p.items[0].id)).toEqual([...ids].sort());
  });

  it("a contact with lines can't be deleted, not even by an admin", async () => {
    const id = await newContact(shopA);
    await open(ahmed, shopA, id);
    expect((await asAdmin("DELETE", `contacts?id=eq.${id}`)).status).toBe(409);
  });
});
