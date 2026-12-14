import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { normalizePhone } from "./normalize-phone";

// T-CON-1: the contacts table. Everyone in the shop reads, adds and edits
// contacts; only an owner or manager sets a credit limit or archives; nobody
// deletes; another shop sees and changes nothing.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;

let next = 10_000_000;
const newPhone = () => `+2010${next++}`;

const contact = (shopId: string, extra: Record<string, unknown> = {}) => ({
  shop_id: shopId,
  name: "Ustaz Mahmoud",
  phone: newPhone(),
  ...extra,
});
const add = (user: TestUser, row: Record<string, unknown>) =>
  asUser(user, "POST", "contacts", row);
const edit = (user: TestUser, id: string, row: Record<string, unknown>) =>
  asUser(user, "PATCH", `contacts?id=eq.${id}`, row);
const rowOf = async (id: string) =>
  rowsOf(await asAdmin("GET", `contacts?id=eq.${id}`))[0];

async function made(row: Record<string, unknown>) {
  const res = await asAdmin("POST", "contacts", row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["ahmed", "hoda", "karim", "mona"].map((n) =>
      createUser(`contacts-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Contacts A ${run}` },
    { name: `Contacts B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("contacts: who can do what", () => {
  it("a cashier adds a contact with only a name and phone: an active customer", async () => {
    const res = await add(karim, contact(shopA));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(rowsOf(res)[0]).toMatchObject({
      type: "customer",
      email: null,
      address: null,
      tax_id: null,
      credit_limit: null,
      is_active: true,
    });
  });

  it("a cashier reads and corrects a contact", async () => {
    const id = await made(contact(shopA));
    expect(
      rowsOf(await asUser(karim, "GET", `contacts?id=eq.${id}`)),
    ).toHaveLength(1);
    expect((await edit(karim, id, { name: "Mahmoud Ali" })).status).toBe(200);
    expect((await rowOf(id)).name).toBe("Mahmoud Ali");
  });

  it("a cashier can't set, change or clear a credit limit, on a new or an old contact", async () => {
    const res = await add(karim, contact(shopA, { credit_limit: 500000 }));
    expect(res.status).toBe(403);

    const id = await made(contact(shopA, { credit_limit: 100000 }));
    for (const credit_limit of [900000, null])
      expect((await edit(karim, id, { credit_limit })).status).toBe(403);
    expect((await rowOf(id)).credit_limit).toBe(100000);

    // A form sends every field: the same limit is not a change.
    const same = await edit(karim, id, { name: "New", credit_limit: 100000 });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
  });

  it("a cashier can't archive a contact or bring one back", async () => {
    const id = await made(contact(shopA));
    expect((await edit(karim, id, { is_active: false })).status).toBe(403);
    const old = await made(contact(shopA, { is_active: false }));
    expect((await edit(karim, old, { is_active: true })).status).toBe(403);
    const born = await add(karim, contact(shopA, { is_active: false }));
    expect(born.status).toBe(403);
  });

  it("an owner elsewhere who is a cashier here is a cashier here", async () => {
    await asAdmin("POST", "shop_members", {
      shop_id: shopB,
      user_id: ahmed.id,
      role: "cashier",
    });
    const id = await made(contact(shopB));
    expect((await edit(ahmed, id, { credit_limit: 1 })).status).toBe(403);
    expect((await edit(ahmed, id, { name: "Fixed" })).status).toBe(200);
  });

  it("an upsert on the phone can't get around the rules", async () => {
    const phone = newPhone();
    const id = await made(contact(shopA, { phone, credit_limit: 1000 }));
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/contacts?on_conflict=shop_id,phone`,
      {
        method: "POST",
        headers: {
          apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
          Authorization: `Bearer ${karim.token}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify(contact(shopA, { phone, credit_limit: 9999 })),
      },
    );
    expect(res.status).toBe(403);
    expect((await rowOf(id)).credit_limit).toBe(1000);
  });

  it("owner and manager set the credit limit and archive", async () => {
    for (const user of [ahmed, hoda]) {
      const res = await add(user, contact(shopA, { credit_limit: 500000 }));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const id = rowsOf(res)[0].id as string;
      const changed = { credit_limit: 0, is_active: false };
      expect((await edit(user, id, changed)).status).toBe(200);
      expect(await rowOf(id)).toMatchObject(changed);
    }
  });

  it("nobody deletes a contact, or moves it to another shop", async () => {
    const id = await made(contact(shopA));
    expect((await asUser(ahmed, "DELETE", `contacts?id=eq.${id}`)).status).toBe(
      403,
    );
    expect((await edit(ahmed, id, { shop_id: shopB })).status).toBe(403);
    expect((await rowOf(id)).shop_id).toBe(shopA);
  });

  it("another shop's owner, or a visitor, reads and changes nothing", async () => {
    const id = await made(contact(shopA));
    expect(rowsOf(await asUser(mona, "GET", `contacts?id=eq.${id}`))).toEqual(
      [],
    );
    expect(rowsOf(await asUser(null, "GET", "contacts"))).toEqual([]);
    // return=minimal: the write rule alone, without the read rule's help.
    const theirs = await asUser(
      mona,
      "POST",
      "contacts",
      contact(shopA),
      "return=minimal",
    );
    expect(theirs.status).toBe(403);
    await asUser(
      mona,
      "PATCH",
      `contacts?id=eq.${id}`,
      { name: "Hacked" },
      "return=minimal",
    );
    expect((await rowOf(id)).name).toBe("Ustaz Mahmoud");
  });
});

describe("contacts: what can be saved", () => {
  it("the same phone twice in one shop is refused, also when archived; another shop may use it", async () => {
    const phone = newPhone();
    await made(contact(shopA, { phone, is_active: false }));
    const again = await add(ahmed, contact(shopA, { phone }));
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain("contacts_shop_id_phone_key");
    expect((await add(mona, contact(shopB, { phone }))).status).toBe(201);
  });

  // The database refuses any other way to write a number: otherwise the
  // same person could be saved twice, as 010... and as +2010...
  it.each([
    "01001234567",
    "201001234567",
    "+2001001234567",
    "+20 1001234567",
    "+20100123456",
    "+201301234567",
    "+0123456789",
    "+1234567890123456",
    "+1001234567",
    "+21001234567",
    "+201001234567\n",
    "",
  ])("the phone %j is refused", async (phone) => {
    const res = await add(ahmed, contact(shopA, { phone }));
    expect(res.status).toBe(400);
  });

  it("whatever normalizePhone gives, the database accepts", async () => {
    for (const typed of [
      "02 2735 1234",
      "03 4871234",
      "040 331 2345",
      "013 3212345",
      "+966 50 123 4567",
      "+1 212 555 0123",
      "+212 612 345 678",
    ]) {
      const phone = normalizePhone(typed);
      expect(normalizePhone(phone ?? "")).toBe(phone);
      const res = await add(ahmed, contact(shopA, { phone }));
      expect(res.status, `${typed}: ${JSON.stringify(res.body)}`).toBe(201);
    }
  });

  it.each([
    [{ name: "" }],
    [{ name: "  " }],
    [{ name: " Mahmoud" }],
    [{ name: "x".repeat(201) }],
    [{ name: null }],
    [{ phone: null }],
    [{ type: "friend" }],
    [{ email: "" }],
    [{ address: "x".repeat(201) }],
    [{ address: "   " }],
    [{ tax_id: "x".repeat(51) }],
    [{ credit_limit: -1 }],
    [{ credit_limit: 12.5 }],
  ])("refused: %j", async (bad) => {
    expect((await add(ahmed, contact(shopA, bad))).status).toBe(400);
  });
});
