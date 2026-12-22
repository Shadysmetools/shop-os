import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { loadSupplierChoices } from "./supplier-choices";

// T-PUR-1: a product's default supplier, used to fill a purchase order from
// the low-stock list. Only a supplier ("supplier" or "both") of the same
// shop, still active when it is picked. Owners and managers set it.
//   shop A: Ahmed (owner), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let product: string;
const contact: Record<string, string> = {};

const add = async (table: string, row: object) =>
  rowsOf(await asAdmin("POST", table, row))[0].id as string;
const setSupplier = (user: TestUser, id: string | null) =>
  asUser(
    user,
    "PATCH",
    `products?id=eq.${product}&select=default_supplier_id`,
    {
      default_supplier_id: id,
    },
  );

beforeAll(async () => {
  [ahmed, karim, mona] = await Promise.all(
    ["ahmed", "karim", "mona"].map((n) =>
      createUser(`defsup-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Default supplier A ${run}` },
    { name: `Default supplier B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  product = await add("products", { shop_id: shopA, name_en: "Cream" });
  const people: [string, string, object][] = [
    ["supplier", shopA, { type: "supplier" }],
    ["both", shopA, { type: "both" }],
    ["customer", shopA, { type: "customer" }],
    ["archived", shopA, { type: "supplier", is_active: false }],
    ["otherShop", shopB, { type: "supplier" }],
  ];
  for (const [key, shop, row] of people)
    contact[key] = await add("contacts", {
      shop_id: shop,
      name: key,
      phone: `+2010${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
      ...row,
    });
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

it("the owner picks a supplier, or one that is also a customer, or none", async () => {
  for (const id of [contact.supplier, contact.both, null]) {
    const res = await setSupplier(ahmed, id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(rowsOf(res)[0].default_supplier_id).toBe(id);
  }
});

it("not a customer, an archived supplier, or another shop's", async () => {
  for (const key of ["customer", "archived", "otherShop"]) {
    const res = await setSupplier(ahmed, contact[key]);
    expect(res.status, key).toBe(409); // supplier_not_found or the foreign key
  }
});

it("an archived supplier stays on the products it was already on", async () => {
  const later = await add("contacts", {
    shop_id: shopA,
    type: "supplier",
    name: "Later archived",
    phone: "+201099998877",
  });
  expect((await setSupplier(ahmed, later)).status).toBe(200);
  await asAdmin("PATCH", `contacts?id=eq.${later}`, { is_active: false });
  // The edit form sends every field again, the supplier too.
  const other = await asUser(
    ahmed,
    "PATCH",
    `products?id=eq.${product}&select=default_supplier_id`,
    { min_stock: 3, default_supplier_id: later },
  );
  expect(other.status, JSON.stringify(other.body)).toBe(200);
  expect(rowsOf(other)[0].default_supplier_id).toBe(later);
});

it("a cashier can't set it", async () => {
  await setSupplier(ahmed, null);
  const res = await setSupplier(karim, contact.supplier);
  expect(rowsOf(res)).toEqual([]);
  const now = await asAdmin(
    "GET",
    `products?id=eq.${product}&select=default_supplier_id`,
  );
  expect(rowsOf(now)[0].default_supplier_id).toBeNull();
});

it("a new product can't start with a customer or another shop's", async () => {
  for (const key of ["customer", "otherShop"]) {
    const res = await asUser(ahmed, "POST", "rpc/create_product", {
      p_shop_id: shopA,
      p_product: { name_en: `No ${key}`, default_supplier_id: contact[key] },
    });
    expect(res.status, key).toBe(409);
  }
});

it("a new product can have one from the start", async () => {
  const res = await asUser(ahmed, "POST", "rpc/create_product", {
    p_shop_id: shopA,
    p_product: { name_en: "Soap", default_supplier_id: contact.both },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const made = await asAdmin(
    "GET",
    `products?id=eq.${res.body as string}&select=default_supplier_id`,
  );
  expect(rowsOf(made)[0].default_supplier_id).toBe(contact.both);
});

it("the form's list: this shop's active suppliers, plus the product's own", async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${ahmed.token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  const names = async (current: string | null) =>
    (await loadSupplierChoices(supabase, shopA, current)).map((c) => c.name);
  expect(await names(null)).toEqual(["both", "supplier"]);
  expect(await names(contact.archived)).toEqual([
    "archived",
    "both",
    "supplier",
  ]);
});
