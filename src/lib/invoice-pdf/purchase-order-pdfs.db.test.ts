import { afterAll, beforeAll, expect, it } from "vitest";

import {
  asAdmin,
  asStorageUser,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-PUR-1: the purchase order PDFs shared with suppliers. The owner and the
// managers keep them in Storage; a cashier (no costs, T-INV-8), another shop
// or a stranger can't read, add or replace one.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let order: string;

const pdf = {
  bytes: new TextEncoder().encode("%PDF-1.4 test"),
  type: "application/pdf",
};
const pathOf = (shop: string, id: string) =>
  `purchase-order-pdfs/${shop}/${id}.pdf`;
const put = (user: TestUser | null, path: string, file = pdf) =>
  asStorageUser(user, "POST", path, file);

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["ahmed", "hoda", "karim", "mona"].map((n) =>
      createUser(`popdfs-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `PO PDFs A ${run}` },
    { name: `PO PDFs B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  const add = async (table: string, row: object) =>
    rowsOf(await asAdmin("POST", table, row))[0].id as string;
  const product = await add("products", {
    shop_id: shopA,
    name_en: "Cream",
    unit: "piece",
  });
  const supplier = await add("contacts", {
    shop_id: shopA,
    type: "supplier",
    name: "Nile",
    phone: "+201112223399",
  });
  order = crypto.randomUUID();
  const saved = await asUser(ahmed, "POST", "rpc/save_purchase_order", {
    p_shop_id: shopA,
    p_id: order,
    p_supplier_id: supplier,
    p_expected_date: null,
    p_lines: [{ product_id: product, qty: 1, unit_cost: 100 }],
  });
  expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);
});

afterAll(async () => {
  await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/purchase-order-pdfs`,
    {
      method: "DELETE",
      headers: {
        apikey: process.env.SUPABASE_SECRET_KEY!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: [`${shopA}/${order}.pdf`] }),
    },
  );
  await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

it("nobody else can add it: a cashier, another shop, logged out", async () => {
  for (const user of [karim, mona, null])
    expect((await put(user, pathOf(shopA, order))).status).not.toBe(200);
});

it("not in another shop's folder, for an unknown order, or under another name", async () => {
  for (const path of [
    pathOf(shopB, order),
    pathOf(shopA, crypto.randomUUID()),
    `purchase-order-pdfs/${shopA}/${order}`,
    `purchase-order-pdfs/${shopA}/more/${order}.pdf`,
  ])
    expect((await put(ahmed, path)).status, path).not.toBe(200);
});

it("only a PDF", async () => {
  const page = { bytes: pdf.bytes, type: "text/html" };
  expect((await put(ahmed, pathOf(shopA, order), page)).status).not.toBe(200);
});

it("the owner adds it, the manager replaces it, only they read it", async () => {
  const path = pathOf(shopA, order);
  const added = await put(ahmed, path);
  expect(added.status, added.body as string).toBe(200);
  expect((await asStorageUser(hoda, "PUT", path, pdf)).status).toBe(200);
  for (const user of [ahmed, hoda])
    expect((await asStorageUser(user, "GET", path)).status).toBe(200);
  for (const user of [karim, mona, null]) {
    expect((await asStorageUser(user, "GET", path)).status).not.toBe(200);
    expect((await asStorageUser(user, "PUT", path, pdf)).status).not.toBe(200);
  }
});
