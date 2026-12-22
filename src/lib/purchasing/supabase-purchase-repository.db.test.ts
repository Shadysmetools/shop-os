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

import type { PurchaseOrderInput, ReceiptInput } from "./purchase-repository";
import { purchaseStatuses, transition } from "./purchase-status";
import { SupabasePurchaseRepository } from "./supabase-purchase-repository";

// T-PUR-1: purchase orders in the database (PRD 05).
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)
//   shop B: Mona (owner)
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let nile: string, both: string, customer: string, monasSupplier: string;
let cream: string, oil: string, monasProduct: string;
let phones = 30000000;

async function insert(table: string, row: Record<string, unknown>) {
  const res = await asAdmin("POST", table, row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}
const newContact = (shopId: string, type: string, name = "Contact") =>
  insert("contacts", {
    shop_id: shopId,
    type,
    name,
    phone: `+2012${phones++}`,
  });
const newProduct = (shopId: string, name: string, unit = "piece") =>
  insert("products", { shop_id: shopId, name_en: name, unit });

const repoFor = (user: TestUser) =>
  new SupabasePurchaseRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );

const order = (over: Partial<PurchaseOrderInput> = {}): PurchaseOrderInput => ({
  id: crypto.randomUUID(),
  supplierId: nile,
  expectedDate: "2027-01-10",
  lines: [
    { productId: cream, qty: 12, unitCost: 2500 },
    { productId: oil, qty: 0.5, unitCost: 1001 },
  ],
  ...over,
});
async function draft(user = ahmed, over: Partial<PurchaseOrderInput> = {}) {
  const input = order(over);
  expect(await repoFor(user).save(shopA, input)).toEqual({ ok: true });
  return input.id;
}

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["Ahmed Samy", "Hoda Adel", "Karim Nabil", "Mona Fathy"].map((name) =>
      createUser(
        `po-${run}-${name.split(" ")[0].toLowerCase()}@example.com`,
        name,
      ),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `PO A ${run}` },
    { name: `PO B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  nile = await newContact(shopA, "supplier", "Nile Cosmetics");
  both = await newContact(shopA, "both", "Ustaz Mahmoud");
  customer = await newContact(shopA, "customer", "Walk-in Wael");
  monasSupplier = await newContact(shopB, "supplier");
  cream = await newProduct(shopA, "Cream");
  oil = await newProduct(shopA, "Oil", "liter");
  monasProduct = await newProduct(shopB, "Mona's");
});

afterAll(async () => {
  // Also proves a shop with purchase orders can still be deleted.
  if (shopA && shopB) {
    const gone = await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
    expect(gone.status, JSON.stringify(gone.body)).toBeLessThan(300);
  }
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("a purchase order", () => {
  it("is saved as a draft PO-0001 with a copy of the products, and changes no stock", async () => {
    const id = await draft();
    const po = await repoFor(ahmed).get(shopA, id);
    expect(po).toMatchObject({
      number: "PO-0001",
      status: "draft",
      supplierId: nile,
      supplierName: "Nile Cosmetics",
      expectedDate: "2027-01-10",
      // 12 × 25.00 + 0.5 × 10.01 = 300.00 + 5.005 → 305.01 (half goes up)
      total: 30000 + 501,
      createdByName: "Ahmed Samy",
      lines: [
        {
          productId: cream,
          nameEn: "Cream",
          unit: "piece",
          qty: 12,
          unitCost: 2500,
          qtyReceived: 0,
          lineTotal: 30000,
        },
        {
          productId: oil,
          nameEn: "Oil",
          unit: "liter",
          qty: 0.5,
          unitCost: 1001,
          qtyReceived: 0,
          lineTotal: 501,
        },
      ],
    });
    const moves = await asAdmin(
      "GET",
      `stock_movements?shop_id=eq.${shopA}&select=id`,
    );
    expect(rowsOf(moves)).toEqual([]);
  });

  it("gets the next number of its own shop, apart from the sales numbers", async () => {
    const second = await draft(hoda);
    expect((await repoFor(hoda).get(shopA, second))?.number).toBe("PO-0002");
    const theirs = crypto.randomUUID();
    expect(
      await repoFor(mona).save(shopB, {
        id: theirs,
        supplierId: monasSupplier,
        expectedDate: null,
        lines: [{ productId: monasProduct, qty: 1, unitCost: 0 }],
      }),
    ).toEqual({ ok: true });
    expect((await repoFor(mona).get(shopB, theirs))?.number).toBe("PO-0001");
    const counters = rowsOf(
      await asAdmin("GET", `doc_counters?shop_id=eq.${shopA}&select=doc_type`),
    );
    expect(counters).toEqual([{ doc_type: "purchase_order" }]);
  });

  it("saved twice with the same id is one order", async () => {
    const input = order();
    expect(await repoFor(ahmed).save(shopA, input)).toEqual({ ok: true });
    expect(await repoFor(ahmed).save(shopA, input)).toEqual({ ok: true });
    // Only the date changes, the lines stay the same: still a draft to edit.
    expect(
      await repoFor(ahmed).save(shopA, { ...input, expectedDate: null }),
    ).toEqual({ ok: true });
    const rows = rowsOf(
      await asAdmin("GET", `purchase_orders?id=eq.${input.id}&select=id`),
    );
    expect(rows).toHaveLength(1);
  });

  it("can be changed while it is a draft or sent", async () => {
    const id = await draft();
    const repo = repoFor(ahmed);
    const lines = [{ productId: oil, qty: 4, unitCost: 2000 }];
    expect(
      await repo.save(shopA, { ...order({ id, lines }), supplierId: both }),
    ).toEqual({ ok: true });
    expect(await repo.markSent(shopA, id)).toEqual({ ok: true });
    expect(
      await repo.save(shopA, order({ id, lines, expectedDate: null })),
    ).toEqual({ ok: true });
    expect(await repo.get(shopA, id)).toMatchObject({
      status: "sent",
      supplierId: nile,
      expectedDate: null,
      total: 8000,
      lines: [{ productId: oil, qty: 4, unitCost: 2000, lineTotal: 8000 }],
    });
  });

  it("is locked once something arrived, or it was cancelled", async () => {
    const repo = repoFor(ahmed);
    const arrived = await draft();
    await repo.markSent(shopA, arrived);
    // What T-PUR-2 will do when the first box arrives.
    await asAdmin(
      "PATCH",
      `purchase_lines?po_id=eq.${arrived}&product_id=eq.${cream}`,
      {
        qty_received: 5,
      },
    );
    await asAdmin("PATCH", `purchase_orders?id=eq.${arrived}`, {
      status: "partially_received",
    });
    expect(await repo.save(shopA, order({ id: arrived }))).toEqual({
      ok: false,
      error: "locked",
    });
    // Cancelling it is allowed: only the rest is cancelled.
    expect(await repo.cancel(shopA, arrived)).toEqual({ ok: true });

    const cancelled = await draft();
    expect(await repo.cancel(shopA, cancelled)).toEqual({ ok: true });
    expect(await repo.save(shopA, order({ id: cancelled }))).toEqual({
      ok: false,
      error: "locked",
    });
  });

  it("can't change a line under a delivery", async () => {
    const id = await draft();
    const line = `purchase_lines?po_id=eq.${id}&product_id=eq.${cream}`;
    const patch = async (path: string, change: object) =>
      (await asAdmin("PATCH", path, change)).status;
    // Nothing arrives on a draft: it wasn't sent.
    expect(await patch(line, { qty_received: 1 })).toBe(400);
    await repoFor(ahmed).markSent(shopA, id);
    expect(await patch(line, { qty_received: 5 })).toBeLessThan(300);
    // What arrived can't be taken back: that would unlock the order.
    expect(await patch(line, { qty_received: 0 })).toBe(400);
    // Changes that keep the line's maths right, so only the lock refuses them.
    for (const change of [
      { position: 9 },
      { name_en: "Other" },
      { qty_ordered: 20, line_total: 50000 },
    ])
      expect(await patch(line, change), JSON.stringify(change)).toBe(400);
    expect(
      await patch(`purchase_orders?id=eq.${id}`, { expected_date: null }),
    ).toBe(400);
    const oil1 = `purchase_lines?po_id=eq.${id}&product_id=eq.${oil}`;
    expect((await asAdmin("DELETE", oil1)).status).toBe(400);
    // Cancelled: nothing more arrives.
    await repoFor(ahmed).cancel(shopA, id);
    expect(await patch(line, { qty_received: 6 })).toBe(400);
  });

  it("is never deleted, not even by the service role", async () => {
    const id = await draft();
    expect(
      (await asAdmin("DELETE", `purchase_orders?id=eq.${id}`)).status,
    ).toBe(400);
  });

  it("moves only as the app's map says", async () => {
    for (const from of purchaseStatuses)
      for (const to of purchaseStatuses.filter((s) => s !== from)) {
        const id = await insert("purchase_orders", {
          shop_id: shopA,
          number: `T-${crypto.randomUUID()}`,
          status: from,
          supplier_id: nile,
          total: 0,
        });
        const res = await asAdmin("PATCH", `purchase_orders?id=eq.${id}`, {
          status: to,
        });
        expect(res.status < 300, `${from} → ${to}`).toBe(
          transition({ status: from }, to).ok,
        );
      }
  });

  it("is marked sent once, and cancelled once", async () => {
    const repo = repoFor(hoda);
    const id = await draft(hoda);
    expect(await repo.markSent(shopA, id)).toEqual({ ok: true });
    expect(await repo.markSent(shopA, id)).toEqual({
      ok: false,
      error: "illegalMove",
    });
    expect(await repo.cancel(shopA, id)).toEqual({ ok: true });
    expect(await repo.cancel(shopA, id)).toEqual({
      ok: false,
      error: "illegalMove",
    });
    expect((await repo.get(shopA, id))?.status).toBe("cancelled");
  });

  it("is listed newest first, by status and supplier", async () => {
    const repo = repoFor(ahmed);
    const fromBoth = await draft(ahmed, { supplierId: both });
    const list = await repo.list(shopA);
    expect(list[0]).toMatchObject({
      id: fromBoth,
      supplierName: "Ustaz Mahmoud",
    });
    expect(
      (await repo.list(shopA, { supplierId: both })).map((o) => o.id),
    ).toEqual([fromBoth]);
    const cancelled = await repo.list(shopA, { status: "cancelled" });
    expect(cancelled.length).toBeGreaterThan(0);
    expect(cancelled.every((o) => o.status === "cancelled")).toBe(true);
  });
});

describe("what a purchase order refuses", () => {
  const refuses = async (
    over: Partial<PurchaseOrderInput>,
    error: string,
    user = ahmed,
  ) =>
    expect(await repoFor(user).save(shopA, order(over))).toEqual({
      ok: false,
      error,
    });

  it("a supplier that is only a customer, inactive, or of another shop", async () => {
    await refuses({ supplierId: customer }, "supplierNotFound");
    await refuses({ supplierId: monasSupplier }, "supplierNotFound");
    const gone = await newContact(shopA, "supplier");
    await asAdmin("PATCH", `contacts?id=eq.${gone}`, { is_active: false });
    await refuses({ supplierId: gone }, "supplierNotFound");
  });

  it("a product of another shop", async () => {
    await refuses(
      { lines: [{ productId: monasProduct, qty: 1, unitCost: 1 }] },
      "productNotFound",
    );
  });

  it("lines that make no sense", async () => {
    for (const lines of [
      [],
      [{ productId: cream, qty: 0, unitCost: 1 }],
      [{ productId: cream, qty: 1, unitCost: -1 }],
      [{ productId: cream, qty: 1, unitCost: 1.5 }],
      [{ productId: cream, qty: 1.0001, unitCost: 1 }],
      [
        { productId: cream, qty: 1, unitCost: 1 },
        { productId: cream, qty: 2, unitCost: 1 },
      ],
    ])
      await refuses({ lines }, "invalidLines");
    await refuses(
      { lines: [{ productId: cream, qty: 1.5, unitCost: 1 }] },
      "wholeUnits",
    );
    await refuses(
      { lines: [{ productId: cream, qty: 999999999, unitCost: 999999999 }] },
      "totalTooBig",
    );
    await refuses({ expectedDate: "next week" }, "invalidDate");
  });

  it("a cashier: no costs, so no purchase orders at all", async () => {
    const id = await draft();
    await refuses({}, "notFound", karim);
    expect(await repoFor(karim).get(shopA, id)).toBeNull();
    expect(await repoFor(karim).list(shopA)).toEqual([]);
    expect(await repoFor(karim).markSent(shopA, id)).toEqual({
      ok: false,
      error: "notFound",
    });
    const lines = await asUser(
      karim,
      "GET",
      `purchase_lines?po_id=eq.${id}&select=unit_cost`,
    );
    expect(rowsOf(lines)).toEqual([]);
  });

  it("another shop's owner, who only gets 'not found'", async () => {
    const id = await draft();
    expect(await repoFor(mona).get(shopA, id)).toBeNull();
    expect(await repoFor(mona).cancel(shopA, id)).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(
      await repoFor(mona).save(
        shopB,
        order({
          id,
          supplierId: monasSupplier,
          lines: [{ productId: monasProduct, qty: 1, unitCost: 1 }],
        }),
      ),
    ).toEqual({
      ok: false,
      error: "notFound",
    });
  });

  it("writing to the tables directly, even as the owner", async () => {
    const id = await draft();
    for (const [method, path, body] of [
      [
        "POST",
        "purchase_orders",
        {
          shop_id: shopA,
          number: "PO-9",
          status: "draft",
          supplier_id: nile,
          total: 0,
        },
      ],
      ["PATCH", `purchase_orders?id=eq.${id}`, { status: "received" }],
      ["PATCH", `purchase_lines?po_id=eq.${id}`, { qty_received: 1 }],
      ["DELETE", `purchase_orders?id=eq.${id}`, undefined],
    ] as const) {
      const res = await asUser(ahmed, method, path, body);
      expect([401, 403], `${method} ${path}`).toContain(res.status);
    }
    expect((await repoFor(ahmed).get(shopA, id))?.status).toBe("draft");
  });
});

// T-PUR-2: goods receipts. What really arrived, one record per delivery,
// changes stock ("purchase" movements) and the order's status.
const onHand = async (product: string) =>
  Number(
    (
      await asUser(ahmed, "POST", "rpc/stock_on_hand", {
        p_product_id: product,
      })
    ).body,
  );
const receipt = (
  poId: string,
  over: Partial<ReceiptInput> = {},
): ReceiptInput => ({
  id: crypto.randomUUID(),
  poId,
  lines: [{ productId: cream, qty: 6, unitCost: 2500 }],
  note: null,
  ...over,
});
async function sent() {
  const id = await draft(); // 12 cream at 25.00, 0.5 l oil at 10.01
  expect(await repoFor(ahmed).markSent(shopA, id)).toEqual({ ok: true });
  return id;
}

describe("receiving goods", () => {
  it("part of it: on hand goes up by what came, the order is partly received", async () => {
    const id = await sent();
    const before = await onHand(cream);
    const input = receipt(id);
    expect(await repoFor(ahmed).receive(shopA, input)).toEqual({ ok: true });

    expect(await onHand(cream)).toBe(before + 6);
    const moves = rowsOf(
      await asAdmin(
        "GET",
        `stock_movements?ref_id=eq.${input.id}&select=product_id,qty,type,ref_type`,
      ),
    );
    expect(moves).toEqual([
      { product_id: cream, qty: 6, type: "purchase", ref_type: "purchase" },
    ]);
    const po = await repoFor(ahmed).get(shopA, id);
    expect(po?.status).toBe("partially_received");
    expect(po?.lines.map((l) => [l.productId, l.qtyReceived])).toEqual([
      [cream, 6],
      [oil, 0],
    ]);
    expect(po?.receipts).toEqual([
      {
        id: input.id,
        receivedAt: expect.any(String),
        receivedByName: "Ahmed Samy",
        note: null,
        lines: [
          {
            productId: cream,
            nameAr: null,
            nameEn: "Cream",
            unit: "piece",
            qty: 6,
            unitCost: 2500,
          },
        ],
      },
    ]);
  });

  it("the rest: the order is received, and its lines stay locked", async () => {
    const id = await sent();
    const repo = repoFor(hoda); // a manager receives too
    await repo.receive(shopA, receipt(id));
    expect(
      await repo.receive(
        shopA,
        receipt(id, {
          lines: [
            { productId: cream, qty: 6, unitCost: 2500 },
            { productId: oil, qty: 0.5, unitCost: 1001 },
          ],
        }),
      ),
    ).toEqual({ ok: true });
    const po = await repo.get(shopA, id);
    expect(po?.status).toBe("received");
    expect(po?.receipts).toHaveLength(2);
    expect(po?.receipts[1].receivedByName).toBe("Hoda Adel");
    expect(await repo.save(shopA, order({ id }))).toEqual({
      ok: false,
      error: "locked",
    });
    // Nothing is left to come.
    expect(await repo.receive(shopA, receipt(id))).toEqual({
      ok: false,
      error: "notReceivable",
    });
  });

  it("sent twice with the same id is one delivery", async () => {
    const id = await sent();
    const input = receipt(id);
    const before = await onHand(cream);
    for (let i = 0; i < 2; i++)
      expect(await repoFor(ahmed).receive(shopA, input)).toEqual({ ok: true });
    expect(await onHand(cream)).toBe(before + 6);
    expect((await repoFor(ahmed).get(shopA, id))?.receipts).toHaveLength(1);
  });

  it("more than ordered only with a note saying why", async () => {
    const id = await sent();
    const repo = repoFor(ahmed);
    const extra = { lines: [{ productId: cream, qty: 13, unitCost: 2500 }] };
    for (const note of [null, "   "])
      expect(
        await repo.receive(shopA, receipt(id, { ...extra, note })),
      ).toEqual({
        ok: false,
        error: "noteRequired",
      });
    expect(
      await repo.receive(
        shopA,
        receipt(id, { ...extra, note: "One free box" }),
      ),
    ).toEqual({ ok: true });
    const po = await repo.get(shopA, id);
    expect(po?.lines[0].qtyReceived).toBe(13);
    expect(po?.receipts[0].note).toBe("One free box");
    expect(po?.status).toBe("partially_received"); // the oil is still to come
  });

  it("counts what already arrived: 6, then 7 of 12 needs a note too", async () => {
    const id = await sent();
    const repo = repoFor(ahmed);
    await repo.receive(shopA, receipt(id)); // 6 of 12
    const before = await onHand(cream);
    // The rest of the cream (6) is fine with the oil; 7 is one too many.
    const lines = [
      { productId: oil, qty: 0.5, unitCost: 1001 },
      { productId: cream, qty: 7, unitCost: 2500 },
    ];
    expect(await repo.receive(shopA, receipt(id, { lines }))).toEqual({
      ok: false,
      error: "noteRequired",
    });
    // Refused: nothing of it counted, the oil neither.
    expect(await onHand(cream)).toBe(before);
    const po = await repo.get(shopA, id);
    expect(po?.status).toBe("partially_received");
    expect(po?.lines.map((l) => l.qtyReceived)).toEqual([6, 0]);
    expect(po?.receipts).toHaveLength(1);
    lines[1].qty = 6;
    expect(await repo.receive(shopA, receipt(id, { lines }))).toEqual({
      ok: true,
    });
    expect((await repo.get(shopA, id))?.status).toBe("received");
  });

  it("keeps the cost the supplier charged on the receipt, not the order's", async () => {
    const id = await sent();
    const lines = [{ productId: cream, qty: 2, unitCost: 3000 }];
    await repoFor(ahmed).receive(shopA, receipt(id, { lines }));
    const po = await repoFor(ahmed).get(shopA, id);
    expect(po?.receipts[0].lines[0].unitCost).toBe(3000);
    expect(po?.lines[0].unitCost).toBe(2500);
  });
});

describe("what receiving refuses", () => {
  it("an order that wasn't sent, or was cancelled", async () => {
    const repo = repoFor(ahmed);
    const notSent = await draft();
    const cancelled = await sent();
    await repo.cancel(shopA, cancelled);
    for (const id of [notSent, cancelled])
      expect(await repo.receive(shopA, receipt(id))).toEqual({
        ok: false,
        error: "notReceivable",
      });
  });

  it("lines that make no sense", async () => {
    const id = await sent();
    const repo = repoFor(ahmed);
    const cases: [ReceiptInput["lines"], string][] = [
      [[], "invalidLines"],
      [[{ productId: cream, qty: 0, unitCost: 1 }], "invalidLines"],
      [[{ productId: cream, qty: -1, unitCost: 1 }], "invalidLines"],
      [[{ productId: cream, qty: 1, unitCost: -1 }], "invalidLines"],
      [
        [
          { productId: cream, qty: 1, unitCost: 1 },
          { productId: cream, qty: 1, unitCost: 1 },
        ],
        "invalidLines",
      ],
      [[{ productId: cream, qty: 1.5, unitCost: 1 }], "wholeUnits"],
      [[{ productId: monasProduct, qty: 1, unitCost: 1 }], "productNotFound"],
    ];
    const before = await onHand(cream);
    for (const [lines, error] of cases)
      expect(
        await repo.receive(shopA, receipt(id, { lines })),
        JSON.stringify(lines),
      ).toEqual({
        ok: false,
        error,
      });
    expect(await onHand(cream)).toBe(before);
    expect((await repo.get(shopA, id))?.status).toBe("sent");
  });

  it("a note longer than 200 letters", async () => {
    const id = await sent();
    expect(
      await repoFor(ahmed).receive(
        shopA,
        receipt(id, { note: "x".repeat(201) }),
      ),
    ).toEqual({ ok: false, error: "invalidLines" });
  });

  it("a cashier, or another shop's owner: not found, and they can't read receipts", async () => {
    const id = await sent();
    const input = receipt(id);
    for (const user of [karim, mona])
      expect(await repoFor(user).receive(shopA, input)).toEqual({
        ok: false,
        error: "notFound",
      });
    await repoFor(ahmed).receive(shopA, input);
    for (const user of [karim, mona]) {
      for (const table of ["goods_receipts", "goods_receipt_lines"])
        expect(
          rowsOf(
            await asUser(user, "GET", `${table}?select=id&shop_id=eq.${shopA}`),
          ),
        ).toEqual([]);
    }
  });

  it("writing to the receipt tables directly, even as the owner", async () => {
    const id = await sent();
    const input = receipt(id);
    await repoFor(ahmed).receive(shopA, input);
    const line = rowsOf(
      await asAdmin(
        "GET",
        `purchase_lines?po_id=eq.${id}&product_id=eq.${cream}&select=id`,
      ),
    )[0].id;
    // Complete rows, so only the missing rights refuse them.
    const fresh = crypto.randomUUID();
    expect(
      (
        await asUser(ahmed, "POST", "goods_receipts", {
          id: fresh,
          shop_id: shopA,
          po_id: id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await asUser(ahmed, "POST", "goods_receipt_lines", {
          shop_id: shopA,
          receipt_id: input.id,
          po_line_id: line,
          product_id: cream,
          qty: 1,
          unit_cost: 1,
        })
      ).status,
    ).toBe(403);
    for (const table of ["goods_receipts", "goods_receipt_lines"]) {
      const key = table === "goods_receipts" ? "id" : "receipt_id";
      const where = `${table}?${key}=eq.${input.id}`;
      expect(
        rowsOf(
          await asUser(ahmed, "PATCH", `${where}&select=*`, { note: "x" }),
        ),
      ).toEqual([]);
      expect(
        rowsOf(await asUser(ahmed, "DELETE", `${where}&select=*`)),
      ).toEqual([]);
    }
  });

  it("a receipt is never changed or deleted, not even by the service role", async () => {
    const id = await sent();
    const input = receipt(id);
    await repoFor(ahmed).receive(shopA, input);
    const receiptRow = `goods_receipts?id=eq.${input.id}`;
    const lineRow = `goods_receipt_lines?receipt_id=eq.${input.id}`;
    expect(
      (await asAdmin("PATCH", receiptRow, { note: "changed" })).status,
    ).toBe(400);
    expect((await asAdmin("PATCH", lineRow, { qty: 1 })).status).toBe(400);
    expect((await asAdmin("DELETE", lineRow)).status).toBe(400);
    expect((await asAdmin("DELETE", receiptRow)).status).toBe(400);
    expect(
      (await repoFor(ahmed).get(shopA, id))?.receipts[0].lines[0].qty,
    ).toBe(6);
  });
});
