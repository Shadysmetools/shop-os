import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  amountPaid,
  biggestDiscount,
  documentTotal,
  lineTotal,
} from "@/lib/pricing";
import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { discountPolicy } from "./discount-policy";
import { planReturn } from "./returns";
import { salesContract, type NewProduct } from "./sales-repository.contract";
import { salesStatuses, salesTypes, transition } from "./sales-status";
import { SupabaseSalesRepository } from "./supabase-sales-repository";

// T-SAL-1: sales documents in the database: the shared rules (as the owner),
// then who may do what, called the way a hostile user could, and two people
// doing it at the same moment.
//   shop A: Ahmed (owner), Hoda (manager), Karim and Sara (cashiers)
//   shop B: Mona (owner)
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, sara: TestUser;
let mona: TestUser;
let shopA: string, shopB: string;
let monasContact: string, monasProduct: string;
let phones = 10000000;

async function insert(table: string, row: Record<string, unknown>) {
  const res = await asAdmin("POST", table, row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}
const newContact = (shopId: string, name = "Customer") =>
  insert("contacts", { shop_id: shopId, name, phone: `+2011${phones++}` });
async function newProduct(
  shopId: string,
  { price, stock = 0, unit = "piece" }: NewProduct,
) {
  const id = await insert("products", {
    shop_id: shopId,
    name_en: "Product",
    sale_price: price,
    unit,
  });
  if (stock)
    await insert("stock_movements?select=id", {
      shop_id: shopId,
      product_id: id,
      qty: stock,
      type: "opening",
    });
  return id;
}
const movementsOf = async (productId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `stock_movements?product_id=eq.${productId}&select=qty,type,ref_type,ref_id,created_by&order=created_at`,
    ),
  );
const onHand = async (productId: string) =>
  (await movementsOf(productId)).reduce((sum, m) => sum + Number(m.qty), 0);

type Level = {
  product_id: string;
  on_hand: number;
  reserved: number;
  available: number;
};
const levels = async (user: TestUser | null, shopId: string, ids: string[]) =>
  asUser(user, "POST", "rpc/stock_levels", {
    p_shop_id: shopId,
    p_product_ids: ids,
  });
const reserved = async (productId: string) =>
  ((await levels(ahmed, shopA, [productId])).body as Level[])[0].reserved;
const breakStock = async (productId: string, qty: number) => {
  await insert("stock_movements?select=id", {
    shop_id: shopA,
    product_id: productId,
    qty: -qty,
    type: "adjustment",
    reason: "damaged",
  });
};

const ledgerOf = async (contactId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `contact_ledger?contact_id=eq.${contactId}&select=amount,entry_type,ref_type,ref_id,created_by&order=seq`,
    ),
  );
const balance = async (contactId: string) =>
  (await ledgerOf(contactId)).reduce((sum, l) => sum + Number(l.amount), 0);
const setCreditLimit = async (id: string, limit: number) => {
  await asAdmin("PATCH", `contacts?id=eq.${id}`, { credit_limit: limit });
};

const repoFor = (user: TestUser) =>
  new SupabaseSalesRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );

/** A draft quotation by `user` for one product; returns its id. */
async function quote(user: TestUser, productId: string, qty = 1) {
  const id = crypto.randomUUID();
  expect(
    await repoFor(user).saveQuotation(shopA, {
      id,
      contactId: await newContact(shopA),
      lines: [{ productId, qty }],
    }),
  ).toEqual({ ok: true });
  return id;
}
async function step(user: TestUser, name: "confirm" | "invoice", id: string) {
  const result = await repoFor(user)[name](shopA, id);
  if (!result.ok) throw new Error(result.error);
  return result.id;
}
const invoiced = async (user: TestUser, productId: string, qty = 1) => {
  const quotation = await quote(user, productId, qty);
  const order = await step(user, "confirm", quotation);
  return { quotation, order, invoice: await step(user, "invoice", order) };
};

beforeAll(async () => {
  [ahmed, hoda, karim, sara, mona] = await Promise.all(
    ["Ahmed Samy", "Hoda Adel", "Karim Nabil", "Sara Ali", "Mona Fathy"].map(
      (name) =>
        createUser(
          `sales-${run}-${name.split(" ")[0].toLowerCase()}@example.com`,
          name,
        ),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Sales A ${run}` },
    { name: `Sales B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopA, user_id: sara.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  monasContact = await newContact(shopB);
  monasProduct = await newProduct(shopB, { price: 100, stock: 5 });
});

afterAll(async () => {
  // Also proves a shop with posted invoices can still be deleted.
  if (shopA && shopB) {
    const gone = await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
    expect(gone.status, JSON.stringify(gone.body)).toBeLessThan(300);
  }
  await Promise.all(
    [ahmed, hoda, karim, sara, mona]
      .filter(Boolean)
      .map((u) => deleteUser(u.id)),
  );
});

salesContract("supabase", () => ({
  repo: repoFor(ahmed),
  cashier: repoFor(karim),
  shopId: shopA,
  newContact: (name) => newContact(shopA, name),
  newProduct: (product) => newProduct(shopA, product),
  setPrice: async (id, price) => {
    await asAdmin("PATCH", `products?id=eq.${id}`, { sale_price: price });
  },
  setCost: async (id, cost) => {
    await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: cost,
    });
  },
  onHand,
  reserved,
  balance,
  setCreditLimit,
  breakStock,
  other: { contactId: monasContact, productId: monasProduct },
}));

describe("sales: who may do what", () => {
  it("a cashier sees only their own sales; owner and manager see all (D4)", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const karims = await invoiced(karim, productId);
    const ids = Object.values(karims);
    for (const id of ids) {
      for (const user of [karim, ahmed, hoda])
        expect((await repoFor(user).get(shopA, id))?.lines).toHaveLength(1);
      expect(await repoFor(sara).get(shopA, id)).toBeNull();
    }
    // Straight to the API, around the app.
    const documents = `sales_documents?select=id&id=in.(${ids})`;
    const lines = `sales_lines?select=id&document_id=in.(${ids})`;
    for (const path of [documents, lines]) {
      expect(rowsOf(await asUser(karim, "GET", path))).toHaveLength(3);
      expect((await asUser(sara, "GET", path)).body).toEqual([]);
      expect((await asUser(mona, "GET", path)).body).toEqual([]);
      expect((await asUser(null, "GET", path)).status).toBe(401);
    }
    // Sara can't work on Karim's either.
    const open = await quote(karim, productId);
    const notFound = { ok: false, error: "notFound" };
    expect(await repoFor(sara).confirm(shopA, open)).toEqual(notFound);
    expect(await repoFor(sara).cancel(shopA, open)).toEqual(notFound);
    expect(
      await repoFor(sara).saveQuotation(shopA, {
        id: open,
        contactId: await newContact(shopA),
        lines: [{ productId, qty: 2 }],
      }),
    ).toEqual(notFound);
  });

  it("a sale the owner confirms stays the cashier's; the stock says who did it", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const order = await step(ahmed, "confirm", await quote(karim, productId));
    const invoice = await step(hoda, "invoice", order);
    expect(await repoFor(karim).get(shopA, invoice)).toMatchObject({
      sellerName: "Karim Nabil",
    });
    expect((await movementsOf(productId)).at(-1)).toMatchObject({
      qty: -1,
      type: "sale",
      ref_type: "sale",
      ref_id: invoice,
      created_by: hoda.id,
    });
  });

  it("the seller's name stays when their account is deleted", async () => {
    const left = await createUser(`sales-${run}-left@example.com`, "Nour Left");
    const member = { shop_id: shopA, user_id: left.id, role: "cashier" };
    await asAdmin("POST", "shop_members", member);
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const quotation = await quote(left, productId);
    await deleteUser(left.id);
    const order = await step(ahmed, "confirm", quotation);
    const invoice = await step(ahmed, "invoice", order);
    for (const id of [quotation, order, invoice])
      expect((await repoFor(ahmed).get(shopA, id))?.sellerName).toBe(
        "Nour Left",
      );
  });

  it("a cashier who left the shop can't see or touch their sales", async () => {
    const left = await createUser(`sales-${run}-gone@example.com`, "Omar Gone");
    const member = { shop_id: shopA, user_id: left.id, role: "cashier" };
    await asAdmin("POST", "shop_members", member);
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const quotation = await quote(left, productId);
    await asAdmin(
      "DELETE",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${left.id}`,
    );
    expect(await repoFor(left).get(shopA, quotation)).toBeNull();
    expect(await repoFor(left).confirm(shopA, quotation)).toEqual({
      ok: false,
      error: "notFound",
    });
    await deleteUser(left.id);
  });

  it("only an owner or manager cancels an invoice", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const { invoice } = await invoiced(karim, productId, 4);
    expect(await repoFor(karim).cancel(shopA, invoice)).toEqual({
      ok: false,
      error: "managerOnly",
    });
    expect(await onHand(productId)).toBe(5);
    expect(await repoFor(hoda).cancel(shopA, invoice)).toEqual({ ok: true });
    // Rule 5: both lines stay, the second is the opposite.
    expect((await movementsOf(productId)).map((m) => m.qty)).toEqual([
      9, -4, 4,
    ]);
  });

  it("another shop can do nothing, with its own shop's id or mine", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const id = await quote(ahmed, productId);
    const order = await step(ahmed, "confirm", await quote(ahmed, productId));
    for (const shop of [shopA, shopB]) {
      const repo = repoFor(mona);
      const notFound = { ok: false, error: "notFound" };
      expect(await repo.get(shop, id)).toBeNull();
      expect(await repo.confirm(shop, id)).toEqual(notFound);
      expect(await repo.invoice(shop, order)).toEqual(notFound);
      expect(await repo.cancel(shop, id)).toEqual(notFound);
      expect(
        await repo.saveQuotation(shop, {
          id,
          contactId: monasContact,
          lines: [{ productId: monasProduct, qty: 1 }],
        }),
      ).toEqual(notFound);
    }
    expect((await repoFor(ahmed).get(shopA, id))?.status).toBe("draft");
    for (const [name, body] of [
      ["save_quotation", { p_id: id, p_contact_id: id, p_lines: [] }],
      ["confirm_quotation", { p_id: id }],
      ["create_sales_invoice", { p_order_id: order }],
      ["cancel_sale", { p_id: id }],
    ] as const) {
      const anon = await asUser(null, "POST", `rpc/${name}`, {
        p_shop_id: shopA,
        ...body,
      });
      expect(anon.status, name).toBe(401);
    }
  });

  it("nobody writes to the tables directly, the owner neither", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const { invoice } = await invoiced(ahmed, productId);
    const write = (
      method: Parameters<typeof asUser>[1],
      path: string,
      body?: object,
    ) => asUser(ahmed, method, path, body, "return=minimal");
    for (const [table, key] of [
      ["sales_documents", "id"],
      ["sales_lines", "document_id"],
    ]) {
      const path = `${table}?${key}=eq.${invoice}`;
      const change = table === "sales_lines" ? { qty: 2 } : { total: 1 };
      expect((await write("PATCH", path, change)).status).toBe(403);
      expect((await write("DELETE", path)).status).toBe(403);
      expect((await write("POST", table, { shop_id: shopA })).status).toBe(403);
    }
    expect(
      (
        await write("PATCH", `doc_counters?shop_id=eq.${shopA}`, {
          last_number: 1,
        })
      ).status,
    ).toBe(403);
  });

  it("the cost is saved on the invoice, and no user can read it", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    await asAdmin("PATCH", `product_costs?product_id=eq.${productId}`, {
      cost_price: 60,
    });
    const { order, invoice } = await invoiced(karim, productId);
    const cost = async (id: string) =>
      rowsOf(
        await asAdmin(
          "GET",
          `sales_lines?document_id=eq.${id}&select=unit_cost`,
        ),
      );
    expect(await cost(invoice)).toEqual([{ unit_cost: 60 }]);
    expect(await cost(order)).toEqual([{ unit_cost: null }]);
    for (const user of [karim, ahmed])
      expect(
        (await asUser(user, "GET", "sales_lines?select=unit_cost")).status,
      ).toBe(403);
  });
});

describe("sales: the database holds the rules, whoever writes", () => {
  it("a posted invoice can't be edited, even with the admin key", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const { invoice } = await invoiced(ahmed, productId);
    const before = await repoFor(ahmed).get(shopA, invoice);
    const lines = `sales_lines?document_id=eq.${invoice}`;
    for (const res of [
      await asAdmin("PATCH", lines, { qty: 2, line_total: 200 }),
      await asAdmin("DELETE", lines),
      await asAdmin("POST", "sales_lines", {
        shop_id: shopA,
        document_id: invoice,
        position: 2,
        product_id: await newProduct(shopA, { price: 1 }),
        unit: "piece",
        qty: 1,
        unit_price: 1,
        line_total: 1,
      }),
      await asAdmin("PATCH", `sales_documents?id=eq.${invoice}`, { total: 1 }),
      await asAdmin("PATCH", `sales_documents?id=eq.${invoice}`, {
        created_by_name: "Forged",
      }),
      await asAdmin("PATCH", `sales_documents?id=eq.${invoice}`, {
        created_by: karim.id,
      }),
      await asAdmin("DELETE", `sales_documents?id=eq.${invoice}`),
    ])
      expect((res.body as { message: string })?.message).toBe("sale_locked");
    expect(await repoFor(ahmed).get(shopA, invoice)).toEqual(before);
  });

  it("the lines of a confirmed order and its quotation are fixed too", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const quotation = await quote(ahmed, productId);
    const order = await step(ahmed, "confirm", quotation);
    for (const id of [quotation, order]) {
      const res = await asAdmin("PATCH", `sales_lines?document_id=eq.${id}`, {
        qty: 2,
        line_total: 200,
      });
      expect((res.body as { message: string })?.message).toBe("sale_locked");
    }
  });

  it("allows the same status changes as the app's map, and no other", async () => {
    for (const type of salesTypes)
      for (const from of salesStatuses[type])
        for (const to of salesStatuses[type].filter((s) => s !== from)) {
          const id = await insert("sales_documents", {
            shop_id: shopA,
            type,
            number: `T-${crypto.randomUUID()}`,
            status: from,
            total: 0,
          });
          const res = await asAdmin("PATCH", `sales_documents?id=eq.${id}`, {
            status: to,
          });
          expect(res.status < 300, `${type}: ${from} → ${to}`).toBe(
            transition({ type, status: from }, to).ok,
          );
        }
  });

  it("counts a line like pricing.ts", async () => {
    for (const [qty, price] of [
      [0.5, 1],
      [0.001, 499],
      [1.005, 100],
      [33.333, 3333],
      [2.675, 1000],
      [123456.789, 98765],
    ]) {
      const productId = await newProduct(shopA, { price, unit: "kg" });
      const id = await quote(ahmed, productId, qty);
      expect(
        (await repoFor(ahmed).get(shopA, id))?.total,
        `${qty} × ${price}`,
      ).toBe(lineTotal(qty, price));
    }
  });

  it("an archived product or contact can't be picked, but may stay", async () => {
    const tea = await newProduct(shopA, { price: 100 });
    const contactId = await newContact(shopA);
    const save = (id: string) =>
      repoFor(ahmed).saveQuotation(shopA, {
        id,
        contactId,
        lines: [{ productId: tea, qty: 1 }],
      });
    const old = crypto.randomUUID();
    expect(await save(old)).toEqual({ ok: true });
    await asAdmin("PATCH", `products?id=eq.${tea}`, { is_active: false });
    expect(await save(old)).toEqual({ ok: true });
    expect(await save(crypto.randomUUID())).toEqual({
      ok: false,
      error: "productNotFound",
    });
    await asAdmin("PATCH", `contacts?id=eq.${contactId}`, { is_active: false });
    expect(await save(old)).toEqual({ ok: true });
    expect(await save(crypto.randomUUID())).toEqual({
      ok: false,
      error: "contactNotFound",
    });
  });
});

describe("stock reservations (T-SAL-2)", () => {
  it("everyone in the shop sees what is available, also from another seller's order", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 10 });
    const order = await step(
      karim,
      "confirm",
      await quote(karim, productId, 4),
    );
    const expected = [
      { product_id: productId, on_hand: 10, reserved: 4, available: 6 },
    ];
    for (const user of [ahmed, hoda, karim, sara])
      expect((await levels(user, shopA, [productId])).body).toEqual(expected);
    // Another shop: nothing, whichever shop id is asked for.
    for (const shopId of [shopA, shopB])
      expect((await levels(mona, shopId, [productId])).body).toEqual([]);
    expect((await levels(null, shopA, [productId])).status).toBe(401);

    // Whose order holds it: only who may see the order (D4).
    const rows = `stock_reservations?select=qty&order_id=eq.${order}`;
    for (const user of [ahmed, hoda, karim])
      expect((await asUser(user, "GET", rows)).body).toEqual([{ qty: 4 }]);
    for (const user of [sara, mona])
      expect((await asUser(user, "GET", rows)).body).toEqual([]);
  });

  it("nobody writes a reservation directly", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 10 });
    const order = await step(
      ahmed,
      "confirm",
      await quote(ahmed, productId, 4),
    );
    const rows = `stock_reservations?order_id=eq.${order}`;
    const row = {
      shop_id: shopA,
      order_id: order,
      product_id: productId,
      qty: 1,
    };
    for (const res of [
      await asUser(ahmed, "POST", "stock_reservations", row),
      await asUser(ahmed, "PATCH", rows, { qty: 1 }),
      await asUser(ahmed, "DELETE", rows),
    ])
      expect(res.status).toBe(403);
    expect(await reserved(productId)).toBe(4);
  });

  it("a held product can still be adjusted: the shelf is the truth", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 5 });
    await step(ahmed, "confirm", await quote(ahmed, productId, 5));
    const res = await asUser(ahmed, "POST", "rpc/adjust_stock", {
      p_product_id: productId,
      p_type: "adjustment",
      p_qty: -2,
      p_reason: "lost",
    });
    expect(res.status).toBe(200);
    expect((await levels(ahmed, shopA, [productId])).body).toEqual([
      { product_id: productId, on_hand: 3, reserved: 5, available: -2 },
    ]);
  });
});

describe("quick sale (T-SAL-3)", () => {
  const sell = (
    user: TestUser,
    productId: string,
    { id = crypto.randomUUID() as string, shopId = shopA, qty = 1 } = {},
  ) =>
    repoFor(user).quickSale(shopId, {
      id,
      lines: [{ productId, qty }],
      total: qty * 100,
    });

  it("a cashier sells: it's theirs, with the cost and a sale line in the stock", async () => {
    const product = await newProduct(shopA, { price: 100, stock: 5 });
    await asAdmin("PATCH", `product_costs?product_id=eq.${product}`, {
      cost_price: 60,
    });
    const id = crypto.randomUUID();
    expect(await sell(karim, product, { id, qty: 2 })).toEqual({
      ok: true,
      id,
    });
    expect((await repoFor(karim).get(shopA, id))?.sellerName).toBe(
      "Karim Nabil",
    );
    expect(await repoFor(sara).get(shopA, id)).toBeNull(); // D4
    expect(await repoFor(hoda).get(shopA, id)).not.toBeNull();
    const [line] = rowsOf(
      await asAdmin("GET", `sales_lines?document_id=eq.${id}&select=unit_cost`),
    );
    expect(line.unit_cost).toBe(60);
    expect((await movementsOf(product)).at(-1)).toMatchObject({
      qty: -2,
      type: "sale",
      ref_id: id,
      created_by: karim.id,
    });
    // It has no order: no invoice can be made from it, and a cashier can't
    // cancel it.
    expect((await repoFor(karim).invoice(shopA, id)).ok).toBe(false);
    expect(await repoFor(karim).cancel(shopA, id)).toEqual({
      ok: false,
      error: "managerOnly",
    });
  });

  it("not for another shop, nor logged out; somebody else's id tells nothing", async () => {
    const product = await newProduct(shopA, { price: 100, stock: 5 });
    const notFound = { ok: false, error: "notFound" };
    expect(await sell(mona, product)).toEqual(notFound);
    expect(await sell(mona, product, { shopId: shopB })).toEqual({
      ok: false,
      error: "productNotFound",
    });
    const res = await asUser(null, "POST", "rpc/quick_sale", {
      p_shop_id: shopA,
      p_id: crypto.randomUUID(),
      p_lines: [{ product_id: product, qty: 1 }],
      p_total: 100,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);

    const id = crypto.randomUUID();
    await sell(karim, product, { id });
    expect(await sell(sara, product, { id })).toEqual(notFound);
    expect(await sell(mona, monasProduct, { id, shopId: shopB })).toEqual(
      notFound,
    );
    expect(await onHand(product)).toBe(4);
  });

  it("an archived product isn't for sale", async () => {
    const product = await newProduct(shopA, { price: 100, stock: 5 });
    await asAdmin("PATCH", `products?id=eq.${product}`, { is_active: false });
    expect(await sell(karim, product)).toEqual({
      ok: false,
      error: "productNotFound",
    });
  });

  it("the last piece at the same moment: sold once, or promised once", async () => {
    for (let i = 0; i < 5; i++) {
      const product = await newProduct(shopA, { price: 100, stock: 1 });
      const quotation = await quote(hoda, product);
      const results = await Promise.all([
        sell(karim, product),
        sell(sara, product),
        repoFor(hoda).confirm(shopA, quotation),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      for (const r of results)
        if (!r.ok)
          expect(r).toMatchObject({ error: "notEnoughStock", available: 0 });
    }
  });

  it("one sale sent four times at once: one invoice, one number", async () => {
    const product = await newProduct(shopA, { price: 100, stock: 9 });
    const last = async () =>
      rowsOf(
        await asAdmin(
          "GET",
          `doc_counters?shop_id=eq.${shopA}&doc_type=eq.invoice&select=last_number`,
        ),
      )[0].last_number as number;
    await sell(karim, product); // there is a counter
    const before = await last();
    const id = crypto.randomUUID();
    for (const r of await Promise.all(
      [1, 2, 3, 4].map(() => sell(karim, product, { id })),
    ))
      expect(r).toEqual({ ok: true, id });
    expect(await onHand(product)).toBe(7);
    expect(await last()).toBe(before + 1);
  });

  it("the same products in another order don't block each other", async () => {
    const a = await newProduct(shopA, { price: 100, stock: 20 });
    const b = await newProduct(shopA, { price: 100, stock: 20 });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repoFor(i % 3 ? karim : sara).quickSale(shopA, {
          id: crypto.randomUUID(),
          lines: (i % 2 ? [a, b] : [b, a]).map((productId) => ({
            productId,
            qty: 1,
          })),
          total: 200,
        }),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await onHand(a)).toBe(10);
  });
});

describe("sales: at the same moment", () => {
  it("two cashiers confirm the last pieces: one order", async () => {
    for (let round = 0; round < 5; round++) {
      const productId = await newProduct(shopA, { price: 100, stock: 1 });
      const quotations = [
        await quote(karim, productId),
        await quote(sara, productId),
      ];
      const results = await Promise.all([
        repoFor(karim).confirm(shopA, quotations[0]),
        repoFor(sara).confirm(shopA, quotations[1]),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual({
        ok: false,
        error: "notEnoughStock",
        productId,
        available: 0,
      });
      expect(await reserved(productId)).toBe(1);
    }
  });

  it("confirmed, invoiced and cancelled all at once: only open orders hold", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 50 });
    const other = await newProduct(shopA, { price: 100, stock: 50 });
    const contactId = await newContact(shopA);
    const drafts = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const id = crypto.randomUUID();
        const lines = [productId, other].map((p) => ({ productId: p, qty: 2 }));
        await repoFor(ahmed).saveQuotation(shopA, {
          id,
          contactId,
          lines: i % 2 ? lines : lines.reverse(),
        });
        return id;
      }),
    );
    const [toInvoice, toCancel, toUndo] = [0, 4, 8].map((n) =>
      drafts.slice(n, n + 4),
    );
    // A deadlock would throw.
    await Promise.all([
      ...toInvoice.map(async (id) =>
        step(ahmed, "invoice", await step(ahmed, "confirm", id)),
      ),
      ...toCancel.map(async (id) =>
        repoFor(hoda).cancel(shopA, await step(ahmed, "confirm", id)),
      ),
      ...toUndo.map(async (id) =>
        repoFor(hoda).cancel(
          shopA,
          await step(ahmed, "invoice", await step(ahmed, "confirm", id)),
        ),
      ),
    ]);
    for (const id of [productId, other]) {
      expect(await onHand(id)).toBe(42); // 4 invoices of 2
      expect(await reserved(id)).toBe(8); // 4 orders open again
    }
    // Every order of the shop, from all the tests above too: it holds exactly
    // its lines while it's confirmed, and nothing otherwise.
    const orders = rowsOf(
      await asAdmin(
        "GET",
        `sales_documents?shop_id=eq.${shopA}&type=eq.order&select=id,status,sales_lines(product_id,qty),stock_reservations(product_id,qty)&stock_reservations.released_at=is.null`,
      ),
    );
    expect(orders.length).toBeGreaterThan(12);
    const key = (rows: unknown) =>
      (rows as { product_id: string; qty: number }[])
        .map((r) => `${r.product_id} ${r.qty}`)
        .sort();
    for (const order of orders)
      expect(key(order.stock_reservations), String(order.status)).toEqual(
        order.status === "confirmed" ? key(order.sales_lines) : [],
      );
  });

  it("the same step twice: done once", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const quotation = await quote(ahmed, productId);
    const twice = async (name: "confirm" | "invoice", id: string) => {
      const results = await Promise.all(
        [1, 2, 3].map(() => repoFor(ahmed)[name](shopA, id)),
      );
      const done = results.filter((r) => r.ok);
      expect(done).toHaveLength(1);
      return (done[0] as { id: string }).id;
    };
    await twice("invoice", await twice("confirm", quotation));
    expect(await onHand(productId)).toBe(8);
  });

  it("two cancels of one invoice: the stock comes back once", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const { invoice } = await invoiced(ahmed, productId, 4);
    const results = await Promise.all(
      [ahmed, hoda, ahmed].map((user) => repoFor(user).cancel(shopA, invoice)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await onHand(productId)).toBe(9);
  });

  it("an order cancelled while it's being invoiced: one of the two", async () => {
    const productId = await newProduct(shopA, { price: 100, stock: 9 });
    const order = await step(
      ahmed,
      "confirm",
      await quote(ahmed, productId, 4),
    );
    const [invoice, cancel] = await Promise.all([
      repoFor(ahmed).invoice(shopA, order),
      repoFor(hoda).cancel(shopA, order),
    ]);
    expect(invoice.ok).toBe(!cancel.ok);
    expect(await onHand(productId)).toBe(invoice.ok ? 5 : 9);
  });

  it("two orders with the same products in another order don't block each other", async () => {
    const a = await newProduct(shopA, { price: 100, stock: 50 });
    const b = await newProduct(shopA, { price: 100, stock: 50 });
    const contactId = await newContact(shopA);
    const orders = await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const id = crypto.randomUUID();
        const lines = [a, b].map((productId) => ({ productId, qty: 1 }));
        await repoFor(ahmed).saveQuotation(shopA, {
          id,
          contactId,
          lines: i % 2 ? lines : lines.reverse(),
        });
        return step(ahmed, "confirm", id);
      }),
    );
    await Promise.all(orders.map((id) => step(ahmed, "invoice", id)));
    expect(await onHand(a)).toBe(42);
    expect(await onHand(b)).toBe(42);
  });

  it("quotations can be saved while their products are being sold", async () => {
    const products = await Promise.all(
      Array.from({ length: 30 }, () =>
        newProduct(shopA, { price: 100, stock: 50 }),
      ),
    );
    const contactId = await newContact(shopA);
    const lines = products
      .sort()
      .reverse() // invoices lock products in id order: come from the other side
      .map((productId) => ({ productId, qty: 1 }));
    const save = async () => {
      const id = crypto.randomUUID();
      expect(
        await repoFor(ahmed).saveQuotation(shopA, { id, contactId, lines }),
      ).toEqual({ ok: true });
      return id;
    };
    const orders: string[] = [];
    for (let i = 0; i < 8; i++)
      orders.push(await step(ahmed, "confirm", await save()));
    // A deadlock would throw.
    await Promise.all(
      orders.flatMap((id) => [step(ahmed, "invoice", id), save(), save()]),
    );
    expect(await onHand(products[0])).toBe(42);
  });

  it("numbers have no gaps and no doubles, also when one request is sent twice", async () => {
    const productId = await newProduct(shopA, { price: 100 });
    const contactId = await newContact(shopA);
    const save = (id: string) =>
      repoFor(ahmed).saveQuotation(shopA, {
        id,
        contactId,
        lines: [{ productId, qty: 1 }],
      });
    const ids = Array.from({ length: 6 }, () => crypto.randomUUID());
    const results = await Promise.all([...ids, ...ids].map(save));
    expect(results.every((r) => r.ok)).toBe(true);
    const numbers = await Promise.all(
      ids.map(async (id) =>
        Number((await repoFor(ahmed).get(shopA, id))!.number.slice(2)),
      ),
    );
    numbers.sort((x, y) => x - y);
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0] + i));
    const [counter] = rowsOf(
      await asAdmin(
        "GET",
        `doc_counters?shop_id=eq.${shopA}&doc_type=eq.quotation&select=last_number`,
      ),
    );
    expect(counter.last_number).toBe(numbers.at(-1));
  });
});

// T-SAL-4: payments, and what the customer owes.
describe("discounts (T-SAL-5): who may do what", () => {
  const ask = async (seller: TestUser, productId: string, discountPct = 25) => {
    const id = crypto.randomUUID();
    const contactId = await newContact(shopA);
    const lines = [{ productId, qty: 1, discountPct }];
    expect(
      await repoFor(seller).saveQuotation(shopA, { id, contactId, lines }),
    ).toEqual({ ok: true });
    return step(seller, "confirm", id);
  };
  const status = async (id: string) =>
    (await repoFor(ahmed).get(shopA, id))?.status;

  it("a manager can't approve or reject, nor another shop's owner", async () => {
    const product = await newProduct(shopA, { price: 1000, stock: 5 });
    // A manager's own big discount waits too.
    for (const seller of [karim, hoda]) {
      const order = await ask(seller, product);
      expect(await status(order)).toBe("pending");
      for (const approve of [true, false]) {
        for (const user of [hoda, seller])
          expect(
            await repoFor(user).decideDiscount(shopA, order, approve),
          ).toEqual({ ok: false, error: "ownerOnly" });
        for (const shop of [shopA, shopB])
          expect(
            (await repoFor(mona).decideDiscount(shop, order, approve)).ok,
          ).toBe(false);
      }
      expect(await status(order)).toBe("pending");
    }
    expect(await repoFor(hoda).pendingApprovals(shopA)).toEqual([]);
    expect(await repoFor(mona).pendingApprovals(shopA)).toEqual([]);
    const anon = await asUser(null, "POST", "rpc/decide_discount", {
      p_shop_id: shopA,
      p_order_id: product,
      p_approve: true,
    });
    expect(anon.status).toBe(401);
  });

  it("who asked and who decided is saved; a cashier sees first names", async () => {
    const product = await newProduct(shopA, { price: 1000, stock: 5 });
    const order = await ask(karim, product);
    await repoFor(ahmed).decideDiscount(shopA, order, true);
    const [row] = rowsOf(
      await asAdmin(
        "GET",
        `approvals?document_id=eq.${order}&select=reason,status,created_by,created_by_name,decided_by,decided_by_name`,
      ),
    );
    expect(row).toEqual({
      reason: "discount_over_20",
      status: "approved",
      created_by: karim.id,
      created_by_name: "Karim Nabil",
      decided_by: ahmed.id,
      decided_by_name: "Ahmed Samy",
    });
    const seen = async (user: TestUser) =>
      (await repoFor(user).get(shopA, order))?.approval?.decidedBy;
    expect(await seen(hoda)).toBe("Ahmed Samy");
    expect(await seen(karim)).toBe("Ahmed");
    // Somebody else's sale (D4), also straight from the API.
    const path = `approvals?document_id=eq.${order}&select=id`;
    expect(rowsOf(await asUser(karim, "GET", path))).toHaveLength(1);
    for (const user of [sara, mona]) {
      expect((await asUser(user, "GET", path)).body).toEqual([]);
      const latest = await asUser(user, "POST", "rpc/sale_approval", {
        p_shop_id: shopA,
        p_document_id: order,
      });
      expect(latest.body).toEqual([]);
    }
    const names = "approvals?select=decided_by_name";
    expect((await asUser(karim, "GET", names)).status).toBe(403);
  });

  it("nobody writes an approval, or a status, directly", async () => {
    const product = await newProduct(shopA, { price: 1000, stock: 5 });
    const order = await ask(karim, product);
    for (const user of [karim, ahmed]) {
      for (const [method, path, body] of [
        ["PATCH", `approvals?document_id=eq.${order}`, { status: "approved" }],
        ["DELETE", `approvals?document_id=eq.${order}`, undefined],
        ["POST", "approvals", { shop_id: shopA, document_id: order }],
        ["PATCH", `sales_documents?id=eq.${order}`, { status: "confirmed" }],
      ] as const)
        expect(
          (await asUser(user, method, path, body, "return=minimal")).status,
        ).toBe(403);
    }
    expect(await status(order)).toBe("pending");
  });

  it("the discount of a confirmed order is fixed, even with the admin key", async () => {
    const product = await newProduct(shopA, { price: 1000, stock: 5 });
    const order = await ask(karim, product, 10);
    const res = await asAdmin("PATCH", `sales_documents?id=eq.${order}`, {
      discount_pct: 50,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("at the same moment: approved or rejected or taken back, only one", async () => {
    for (let i = 0; i < 5; i++) {
      const product = await newProduct(shopA, { price: 1000, stock: 5 });
      const order = await ask(karim, product);
      const results = await Promise.all([
        repoFor(ahmed).decideDiscount(shopA, order, true),
        repoFor(ahmed).decideDiscount(shopA, order, false),
        repoFor(karim).cancel(shopA, order),
      ]);
      // An approved order can still be cancelled after.
      const [approved, rejected] = results;
      expect([approved, rejected].filter((r) => r.ok).length).toBeLessThan(2);
      const end = await status(order);
      expect(await reserved(product)).toBe(end === "confirmed" ? 1 : 0);
    }
  });

  it("counts the rule and the total like the app", async () => {
    for (const [line, whole] of [
      [10, 11.11],
      [10, 11.12],
      [20, 0],
      [0, 20],
      [20, 0.01],
      [19.99, 0.01],
      [33.33, 7.77],
    ]) {
      const product = await newProduct(shopA, { price: 33333, stock: 5 });
      const lines = [{ productId: product, qty: 1, discountPct: line }];
      const id = crypto.randomUUID();
      const contactId = await newContact(shopA);
      await repoFor(karim).saveQuotation(shopA, {
        id,
        contactId,
        lines,
        discountPct: whole,
      });
      const order = await repoFor(karim).get(
        shopA,
        await step(karim, "confirm", id),
      );
      expect(order?.total, `${line} + ${whole}`).toBe(
        documentTotal([{ ...lines[0], unitPrice: 33333 }], whole),
      );
      const answer = discountPolicy.check(
        biggestDiscount(lines, whole),
        "cashier",
      );
      expect(order?.status, `${line} + ${whole}`).toBe(
        answer === "ok" ? "confirmed" : "pending",
      );
      if (order?.approval)
        expect(order.approval.discountPct).toBe(biggestDiscount(lines, whole));
    }
  });

  it("the app that runs meanwhile still saves and sells", async () => {
    const product = await newProduct(shopA, { price: 1000, stock: 5 });
    const id = crypto.randomUUID();
    const old = [{ product_id: product, qty: 1 }];
    const saved = await asUser(karim, "POST", "rpc/save_quotation", {
      p_shop_id: shopA,
      p_id: id,
      p_contact_id: await newContact(shopA),
      p_lines: old,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);
    const sold = await asUser(karim, "POST", "rpc/quick_sale", {
      p_shop_id: shopA,
      p_id: crypto.randomUUID(),
      p_lines: old,
      p_total: 1000,
      p_contact_id: null,
      p_payments: null,
      p_over_limit_ok: false,
    });
    expect(sold.status, JSON.stringify(sold.body)).toBeLessThan(300);
  });
});

describe("payments: who may do what", () => {
  const onAccount = async (user: TestUser, contactId: string, price = 1000) => {
    const id = crypto.randomUUID();
    const productId = await newProduct(shopA, { price, stock: 9 });
    const sell = (options: { overLimitOk?: boolean } = {}) =>
      repoFor(user).quickSale(shopA, {
        id,
        contactId,
        lines: [{ productId, qty: 1 }],
        total: price,
        payments: [],
        ...options,
      });
    return { id, productId, sell };
  };
  const cash = (invoiceId: string, amount: number) => ({
    id: crypto.randomUUID(),
    invoiceId,
    method: "cash" as const,
    amount,
  });

  it("over the limit a cashier can't go on, whatever the browser sends", async () => {
    const contactId = await newContact(shopA);
    await setCreditLimit(contactId, 400);
    const { sell, productId } = await onAccount(karim, contactId);
    const over = { ok: false, error: "overLimit", over: 600 };
    expect(await sell()).toEqual(over);
    expect(await sell({ overLimitOk: true })).toEqual(over);
    expect(await onHand(productId)).toBe(9);
    expect(await ledgerOf(contactId)).toEqual([]);

    const manager = await onAccount(hoda, contactId);
    expect(await manager.sell()).toEqual(over);
    expect(await manager.sell({ overLimitOk: true })).toMatchObject({
      ok: true,
    });
  });

  it("the balance says what happened, and who did it", async () => {
    const contactId = await newContact(shopA);
    const { id, sell } = await onAccount(karim, contactId);
    await sell();
    const payment = cash(id, 400);
    await repoFor(ahmed).addPayment(shopA, payment);
    await repoFor(hoda).cancel(shopA, id);
    expect(await ledgerOf(contactId)).toMatchObject([
      { amount: 1000, entry_type: "invoice", ref_id: id, created_by: karim.id },
      {
        amount: -400,
        entry_type: "payment",
        ref_type: "payment",
        ref_id: payment.id,
        created_by: ahmed.id,
      },
      { amount: -1000, entry_type: "invoice", created_by: hoda.id },
      { amount: 400, entry_type: "payment", created_by: hoda.id },
    ]);
  });

  it("only who sees the sale sees its payments, or takes one (D4)", async () => {
    const { id, sell } = await onAccount(karim, await newContact(shopA));
    await sell();
    expect(await repoFor(karim).addPayment(shopA, cash(id, 100))).toEqual({
      ok: true,
    });
    const seen = async (user: TestUser) =>
      rowsOf(
        await asUser(
          user,
          "GET",
          `payments?document_id=eq.${id}&select=amount`,
        ),
      ).length;
    expect(await seen(karim)).toBe(1);
    expect(await seen(hoda)).toBe(1);
    for (const user of [sara, mona]) {
      expect(await seen(user)).toBe(0);
      expect(await repoFor(user).addPayment(shopA, cash(id, 100))).toEqual({
        ok: false,
        error: "notFound",
      });
    }
    expect(await repoFor(mona).addPayment(shopB, cash(id, 100))).toEqual({
      ok: false,
      error: "notFound",
    });
    const anon = await asUser(null, "POST", "rpc/add_invoice_payment", {
      p_shop_id: shopA,
      p_id: crypto.randomUUID(),
      p_invoice_id: id,
      p_method: "cash",
      p_amount: 100,
    });
    expect(anon.status).toBe(401);
  });

  it("nobody writes a payment directly, or reads the full name on it", async () => {
    const { id, sell } = await onAccount(ahmed, await newContact(shopA));
    await sell();
    await repoFor(ahmed).addPayment(shopA, cash(id, 100));
    const path = `payments?document_id=eq.${id}`;
    for (const [method, url, body] of [
      ["POST", "payments", { shop_id: shopA, document_id: id }],
      ["PATCH", path, { amount: 1 }],
      ["DELETE", path, undefined],
      ["GET", "payments?select=created_by_name", undefined],
    ] as const)
      expect(
        (await asUser(ahmed, method, url, body, "return=minimal")).status,
        method,
      ).toBe(403);
  });

  it("at the same moment: never paid twice, never over the limit twice", async () => {
    const contactId = await newContact(shopA);
    const { id, sell } = await onAccount(karim, contactId);
    await sell();
    const paid = await Promise.all(
      [karim, ahmed, hoda].map((u) =>
        repoFor(u).addPayment(shopA, cash(id, 1000)),
      ),
    );
    expect(paid.filter((r) => r.ok)).toHaveLength(1);
    expect(await balance(contactId)).toBe(0);

    await setCreditLimit(contactId, 1000);
    const sales = await Promise.all(
      [karim, sara, hoda].map((u) => onAccount(u, contactId)),
    );
    const sold = await Promise.all(sales.map((s) => s.sell()));
    expect(sold.filter((r) => r.ok)).toHaveLength(1);
    expect(await balance(contactId)).toBe(1000);
  });

  it("one payment sent four times at once is saved once", async () => {
    const contactId = await newContact(shopA);
    const { id, sell } = await onAccount(karim, contactId);
    await sell();
    const payment = cash(id, 300);
    for (const r of await Promise.all(
      [1, 2, 3, 4].map(() => repoFor(karim).addPayment(shopA, payment)),
    ))
      expect(r).toEqual({ ok: true });
    expect(await balance(contactId)).toBe(700);
  });

  it("paid while it's being cancelled: nothing is left over", async () => {
    for (let i = 0; i < 5; i++) {
      const contactId = await newContact(shopA);
      const { id, sell } = await onAccount(ahmed, contactId);
      await sell();
      await Promise.all([
        repoFor(ahmed).addPayment(shopA, cash(id, 1000)),
        repoFor(hoda).cancel(shopA, id),
      ]);
      expect(await balance(contactId)).toBe(0);
      const { payments } = (await repoFor(ahmed).get(shopA, id))!;
      expect(
        payments.reduce(
          (sum, p) => sum + (p.direction === "in" ? p.amount : -p.amount),
          0,
        ),
      ).toBe(0);
    }
  });
});

describe("returns (T-SAL-6): who may do what", () => {
  /** `user` sells 3 for 1,000 each, on the customer's account. */
  async function sold(user: TestUser, paid = 0) {
    const id = crypto.randomUUID();
    const contactId = await newContact(shopA);
    const productId = await newProduct(shopA, { price: 1000, stock: 9 });
    const result = await repoFor(user).quickSale(shopA, {
      id,
      contactId,
      lines: [{ productId, qty: 3 }],
      total: 3000,
      payments: paid ? [{ method: "cash", amount: paid }] : [],
    });
    expect(result).toEqual({ ok: true, id });
    return { id, contactId, productId };
  }
  const one = (
    sale: { id: string; productId: string },
    refund = 0,
    qty = 1,
  ) => ({
    id: crypto.randomUUID(),
    invoiceId: sale.id,
    lines: [{ productId: sale.productId, qty }],
    reason: "wrong_item" as const,
    refundMethod: refund ? ("cash" as const) : null,
    refund,
  });

  it("a cashier returns their own sale: the stock and the balance say so", async () => {
    const sale = await sold(karim);
    const back = one(sale);
    expect(await repoFor(karim).returnItems(shopA, back)).toEqual({ ok: true });
    expect((await movementsOf(sale.productId)).at(-1)).toMatchObject({
      qty: 1,
      type: "returned",
      ref_type: "sale",
      ref_id: sale.id,
      created_by: karim.id,
    });
    expect((await ledgerOf(sale.contactId)).at(-1)).toMatchObject({
      amount: -1000,
      entry_type: "return",
      ref_type: "return",
      ref_id: back.id,
      created_by: karim.id,
    });
  });

  it("only who sees the sale sees its returns, or makes one (D4)", async () => {
    const sale = await sold(karim);
    const notFound = { ok: false, error: "notFound" };
    for (const user of [sara, mona])
      expect(await repoFor(user).returnItems(shopA, one(sale))).toEqual(
        notFound,
      );
    expect(await repoFor(mona).returnItems(shopB, one(sale))).toEqual(notFound);
    expect(await repoFor(hoda).returnItems(shopA, one(sale))).toEqual({
      ok: true,
    });
    const seen = async (user: TestUser, table: string) =>
      rowsOf(
        await asUser(
          user,
          "GET",
          `${table}?document_id=eq.${sale.id}&select=id`,
        ),
      ).length;
    for (const table of ["sales_returns", "sales_return_lines"]) {
      for (const user of [karim, hoda, ahmed])
        expect(await seen(user, table), table).toBe(1);
      for (const user of [sara, mona])
        expect(await seen(user, table), table).toBe(0);
    }
    const anon = await asUser(null, "POST", "rpc/return_sale", {
      p_shop_id: shopA,
      p_id: crypto.randomUUID(),
      p_invoice_id: sale.id,
      p_lines: [{ product_id: sale.productId, qty: 1 }],
      p_reason: "other",
      p_refund_method: null,
      p_refund: 0,
    });
    expect(anon.status).toBe(401);
  });

  it("counts what the items are worth like the app", async () => {
    // The database refuses a refund that isn't its own answer, to the piastre.
    const products = [
      { price: 333, unit: "piece", qty: 3, discountPct: 0 },
      { price: 1999, unit: "kg", qty: 1.255, discountPct: 12.5 },
      { price: 7, unit: "piece", qty: 5, discountPct: 33.33 },
    ] as const;
    for (const discountPct of [0, 7, 19.99, 100]) {
      const lines = await Promise.all(
        products.map(async ({ price, unit, qty, discountPct }) => ({
          productId: await newProduct(shopA, { price, unit, stock: 9 }),
          qty,
          discountPct,
          unitPrice: price,
        })),
      );
      const id = crypto.randomUUID();
      const total = documentTotal(lines, discountPct);
      const repo = repoFor(ahmed);
      expect(
        await repo.quickSale(shopA, { id, lines, discountPct, total }),
      ).toEqual({ ok: true, id });

      const [a, b, c] = lines.map((l) => l.productId);
      for (const back of [
        [{ productId: b, qty: 0.333 }],
        [
          { productId: a, qty: 1 },
          { productId: c, qty: 2 },
        ],
        [{ productId: c, qty: 3 }],
        [
          { productId: a, qty: 2 },
          { productId: b, qty: 0.922 },
        ],
      ]) {
        const plan = planReturn((await repo.get(shopA, id))!, back);
        expect(
          await repo.returnItems(shopA, {
            id: crypto.randomUUID(),
            invoiceId: id,
            lines: back,
            reason: "other",
            refundMethod: "cash",
            refund: plan.refund,
          }),
        ).toEqual({ ok: true });
      }
      const { returns, payments } = (await repo.get(shopA, id))!;
      expect(returns.reduce((sum, r) => sum + r.amount, 0)).toBe(total);
      expect(amountPaid(payments)).toBe(0);
    }
  });

  it("nobody writes a return directly", async () => {
    const sale = await sold(ahmed);
    await repoFor(ahmed).returnItems(shopA, one(sale));
    for (const table of ["sales_returns", "sales_return_lines"]) {
      const path = `${table}?document_id=eq.${sale.id}`;
      for (const [method, url, body] of [
        ["POST", table, { shop_id: shopA, document_id: sale.id }],
        ["PATCH", path, { shop_id: shopA }],
        ["DELETE", path, undefined],
      ] as const)
        expect(
          (await asUser(ahmed, method, url, body, "return=minimal")).status,
          `${method} ${table}`,
        ).toBe(403);
    }
  });

  it("at the same moment: never more back than was sold, one request once", async () => {
    const sale = await sold(karim, 3000);
    const all = await Promise.all(
      [karim, ahmed, hoda].map((u) =>
        repoFor(u).returnItems(shopA, one(sale, 2000, 2)),
      ),
    );
    expect(all.filter((r) => r.ok)).toHaveLength(1);
    expect(await onHand(sale.productId)).toBe(8);

    const last = one(sale, 1000);
    for (const r of await Promise.all(
      [1, 2, 3, 4].map(() => repoFor(karim).returnItems(shopA, last)),
    ))
      expect(r).toEqual({ ok: true });
    expect(await onHand(sale.productId)).toBe(9);
    expect(await balance(sale.contactId)).toBe(0);
  });

  it("returned while it's paid or cancelled: stock and money stay right", async () => {
    for (let i = 0; i < 5; i++) {
      const sale = await sold(ahmed);
      const [back, , gone] = await Promise.all([
        repoFor(ahmed).returnItems(shopA, one(sale)),
        repoFor(ahmed).addPayment(shopA, {
          id: crypto.randomUUID(),
          invoiceId: sale.id,
          method: "cash",
          amount: 3000,
        }),
        repoFor(hoda).cancel(shopA, sale.id),
      ]);
      expect(back.ok && gone.ok).toBe(false);
      const { status, payments, returns } = (await repoFor(ahmed).get(
        shopA,
        sale.id,
      ))!;
      const paid = payments.reduce(
        (sum, p) => sum + (p.direction === "in" ? p.amount : -p.amount),
        0,
      );
      const owed =
        status === "cancelled" ? 0 : 3000 - (returns.length ? 1000 : 0);
      expect(await balance(sale.contactId)).toBe(owed - paid);
      expect(await onHand(sale.productId)).toBe(
        status === "cancelled" ? 9 : 6 + returns.length,
      );
    }
  });
});
