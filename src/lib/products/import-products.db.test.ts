import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-INV-5: import_products(shop, rows) saves every product, its cost and
// its opening stock in ONE transaction: all rows or none.
//   shop A: Ahmed (owner), Mai (manager), Karim (cashier). Shop B: Mona.
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, mai: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;

const row = (n: string, extra: Record<string, unknown> = {}) => ({
  name_ar: null,
  name_en: `${n} ${run}`,
  sku: `${n}-${run}`,
  barcode: null,
  unit: "piece",
  sale_price: 1500,
  cost_price: 1000,
  min_stock: 0,
  opening_stock: 0,
  ...extra,
});

const importRows = (as: TestUser, shopId: string, rows: unknown[]) =>
  asUser(as, "POST", "rpc/import_products", {
    p_shop_id: shopId,
    p_rows: rows,
  });

const productsNamed = async (prefix: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `products?select=id,name_en,sale_price,unit,min_stock,product_costs(cost_price)&name_en=like.${encodeURIComponent(prefix)}*`,
    ),
  );

beforeAll(async () => {
  [ahmed, mai, karim, mona] = await Promise.all(
    ["ahmed", "mai", "karim", "mona"].map((n) =>
      createUser(`imp-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Import A ${run}` },
    { name: `Import B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: mai.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
});

afterAll(async () => {
  if (shopA) await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, mai, karim, mona].map((u) => u && deleteUser(u.id)),
  );
});

describe("import_products", () => {
  it("creates the products, their costs and opening stock", async () => {
    const res = await importRows(ahmed, shopA, [
      row("Tea", { opening_stock: 10, cost_price: 1200 }),
      row("Oil", { unit: "liter", opening_stock: 2.5 }),
      row("Salt"),
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toBe(3);

    const [tea] = await productsNamed(`Tea ${run}`);
    expect(tea).toMatchObject({
      sale_price: 1500,
      product_costs: [{ cost_price: 1200 }],
    });
    const moves = rowsOf(
      await asAdmin(
        "GET",
        `stock_movements?select=qty,type,created_by,products(name_en)&shop_id=eq.${shopA}`,
      ),
    );
    expect(
      moves.map((m) => [
        (m.products as { name_en: string }).name_en,
        Number(m.qty),
        m.type,
        m.created_by,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [`Tea ${run}`, 10, "opening", ahmed.id],
        [`Oil ${run}`, 2.5, "opening", ahmed.id],
      ]),
    );
    // No opening stock: no movement.
    expect(moves).toHaveLength(2);
  });

  it("a manager may import; the opening stock below the minimum opens a low-stock alert", async () => {
    const res = await importRows(mai, shopA, [
      row("Low", { opening_stock: 1, min_stock: 5 }),
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [low] = await productsNamed(`Low ${run}`);
    const alerts = rowsOf(
      await asAdmin(
        "GET",
        `stock_alerts?select=id&product_id=eq.${low.id}&resolved_at=is.null`,
      ),
    );
    expect(alerts).toHaveLength(1);
  });

  it.each([
    ["a cashier", () => karim, () => shopA],
    ["another shop's owner", () => mona, () => shopA],
  ])("%s: refused, nothing created", async (_, who, shop) => {
    const res = await importRows(who(), shop(), [row("Nope")]);
    expect(res.status).toBe(403);
    expect(await productsNamed(`Nope ${run}`)).toEqual([]);
  });

  it("one bad row (a SKU the shop already has): nothing is created", async () => {
    const res = await importRows(ahmed, shopA, [
      row("Fresh"),
      row("Dup", { sku: `Tea-${run}` }),
    ]);
    expect(res.status).toBe(409);
    expect(await productsNamed(`Fresh ${run}`)).toEqual([]);
  });

  it("pieces with half a unit, or too many rows: refused", async () => {
    const half = await importRows(ahmed, shopA, [
      row("Half", { opening_stock: 1.5 }),
    ]);
    expect(half.status).toBe(400);
    expect(JSON.stringify(half.body)).toMatch(/whole/);
    const many = await importRows(
      ahmed,
      shopA,
      Array.from({ length: 5001 }, (_, i) => row(`M${i}`)),
    );
    expect(many.status).toBe(400);
    expect(await productsNamed(`Half ${run}`)).toEqual([]);
  });

  it("'NaN' or a negative number sent directly: refused, nothing created", async () => {
    for (const bad of [
      { min_stock: "NaN" },
      { opening_stock: "NaN" },
      { opening_stock: -1 },
      { opening_stock: 1.2345, unit: "kg" },
    ]) {
      const res = await importRows(ahmed, shopA, [row("Bad", bad)]);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await productsNamed(`Bad ${run}`)).toEqual([]);
  });
});
