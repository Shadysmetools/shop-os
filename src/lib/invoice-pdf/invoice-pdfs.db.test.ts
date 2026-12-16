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

// T-SAL-7: the PDFs shared with customers. Whoever may see an invoice may
// keep its PDF in Storage; nobody else can read, add or replace it.
//   shop A: Ahmed (owner), Karim and Sara (cashiers)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, karim: TestUser, sara: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let invoice: string; // Karim's
let quotation: string; // Karim's too

const pdf = {
  bytes: new TextEncoder().encode("%PDF-1.4 test"),
  type: "application/pdf",
};
const pathOf = (shop: string, id: string) => `invoice-pdfs/${shop}/${id}.pdf`;
const put = (user: TestUser | null, path: string, file = pdf) =>
  asStorageUser(user, "POST", path, file);

beforeAll(async () => {
  [ahmed, karim, sara, mona] = await Promise.all(
    ["ahmed", "karim", "sara", "mona"].map((n) =>
      createUser(`pdfs-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `PDFs A ${run}` },
    { name: `PDFs B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopA, user_id: sara.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  const product = rowsOf(
    await asAdmin("POST", "products", {
      shop_id: shopA,
      name_en: "Cable",
      sale_price: 1000,
      unit: "piece",
    }),
  )[0].id;
  await asAdmin("POST", "stock_movements?select=id", {
    shop_id: shopA,
    product_id: product,
    qty: 5,
    type: "opening",
  });
  const contact = rowsOf(
    await asAdmin("POST", "contacts", {
      shop_id: shopA,
      name: "Customer",
      phone: "+201112223334",
    }),
  )[0].id;
  const lines = [{ product_id: product, qty: 1 }];
  invoice = crypto.randomUUID();
  const sold = await asUser(karim, "POST", "rpc/quick_sale", {
    p_shop_id: shopA,
    p_id: invoice,
    p_lines: lines,
    p_total: 1000,
  });
  expect(sold.status, JSON.stringify(sold.body)).toBeLessThan(300);
  quotation = crypto.randomUUID();
  const quoted = await asUser(karim, "POST", "rpc/save_quotation", {
    p_shop_id: shopA,
    p_id: quotation,
    p_contact_id: contact,
    p_lines: lines,
  });
  expect(quoted.status, JSON.stringify(quoted.body)).toBeLessThan(300);
});

afterAll(async () => {
  await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/invoice-pdfs`,
    {
      method: "DELETE",
      headers: {
        apikey: process.env.SUPABASE_SECRET_KEY!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: [`${shopA}/${invoice}.pdf`] }),
    },
  );
  await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, karim, sara, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

it("nobody else can add it: another cashier, another shop, logged out", async () => {
  for (const user of [sara, mona, null])
    expect((await put(user, pathOf(shopA, invoice))).status).not.toBe(200);
});

it("not in another shop's folder, for a quotation, or under another name", async () => {
  for (const path of [
    pathOf(shopB, invoice),
    pathOf(shopA, quotation),
    pathOf(shopA, crypto.randomUUID()),
    `invoice-pdfs/${shopA}/${invoice}`,
    `invoice-pdfs/${shopA}/more/${invoice}.pdf`,
    `invoice-pdfs/${invoice}.pdf`,
  ])
    expect((await put(karim, path)).status, path).not.toBe(200);
});

it("only a PDF", async () => {
  const page = { bytes: pdf.bytes, type: "text/html" };
  expect((await put(karim, pathOf(shopA, invoice), page)).status).not.toBe(200);
});

it("the cashier who sold it adds and replaces it; the owner too", async () => {
  const path = pathOf(shopA, invoice);
  const added = await put(karim, path);
  expect(added.status, added.body as string).toBe(200);
  for (const user of [karim, ahmed])
    expect((await asStorageUser(user, "PUT", path, pdf)).status).toBe(200);
});

it("then only they can read it, and nobody else can replace it", async () => {
  const path = pathOf(shopA, invoice);
  for (const user of [karim, ahmed])
    expect((await asStorageUser(user, "GET", path)).status).toBe(200);
  for (const user of [sara, mona, null]) {
    expect((await asStorageUser(user, "GET", path)).status).not.toBe(200);
    expect((await asStorageUser(user, "PUT", path, pdf)).status).not.toBe(200);
  }
});
