import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-INV-4: low-stock alerts in the database. sync_stock_alert(product) opens
// one alert when on hand <= min stock (and min stock > 0), and closes it
// when stock is back above. One open alert per product, ever.
//   shop A: Ahmed (owner), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;

async function newProduct(shopId: string, minStock: number) {
  const res = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: `Alert ${run}`,
    min_stock: minStock,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }[])[0].id;
}

// A movement inserted directly (admin), like a sale or purchase will be.
const move = (shopId: string, productId: string, qty: number, type: string) =>
  asAdmin("POST", "stock_movements", {
    shop_id: shopId,
    product_id: productId,
    qty,
    type,
  });

const sync = (user: TestUser, productId: string) =>
  asUser(user, "POST", "rpc/sync_stock_alert", { p_product_id: productId });

const alertsOf = async (productId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `stock_alerts?product_id=eq.${productId}&order=created_at`,
    ),
  );
const openAlerts = async (productId: string) =>
  (await alertsOf(productId)).filter((a) => a.resolved_at === null);

beforeAll(async () => {
  [ahmed, karim, mona] = await Promise.all(
    ["ahmed", "karim", "mona"].map((n) =>
      createUser(`alerts-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Alerts A ${run}` },
    { name: `Alerts B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("sync_stock_alert", () => {
  it("min 5, on hand 6, sell 2: one alert opens (PRD INV-7)", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 6, "opening");
    expect((await sync(ahmed, product)).body).toBe("unchanged");
    expect(await alertsOf(product)).toHaveLength(0);

    await move(shopA, product, -2, "sale");
    expect((await sync(karim, product)).body).toBe("opened");
    const [alert] = await openAlerts(product);
    expect(alert).toMatchObject({ shop_id: shopA, level: 4, min_stock: 5 });
  });

  it("more sales while open: no duplicate", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 3, "opening");
    await sync(ahmed, product);
    await move(shopA, product, -1, "sale");
    expect((await sync(ahmed, product)).body).toBe("unchanged");
    expect(await alertsOf(product)).toHaveLength(1);
  });

  it("exactly at min stock counts as low", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 5, "opening");
    expect((await sync(ahmed, product)).body).toBe("opened");
  });

  it("a purchase above min closes it; dropping again opens a new one", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 2, "opening");
    await sync(ahmed, product);

    await move(shopA, product, 10, "purchase");
    expect((await sync(ahmed, product)).body).toBe("resolved");
    expect(await openAlerts(product)).toHaveLength(0);
    expect((await alertsOf(product))[0].resolved_at).not.toBeNull();

    await move(shopA, product, -8, "sale");
    expect((await sync(ahmed, product)).body).toBe("opened");
    expect(await alertsOf(product)).toHaveLength(2);
  });

  it("min stock 0 means not watched: never an alert", async () => {
    const product = await newProduct(shopA, 0);
    expect((await sync(ahmed, product)).body).toBe("unchanged");
    expect(await alertsOf(product)).toHaveLength(0);
  });

  it("lowering min stock below on hand closes the alert", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 3, "opening");
    await sync(ahmed, product);
    await asAdmin("PATCH", `products?id=eq.${product}`, { min_stock: 2 });
    expect((await sync(ahmed, product)).body).toBe("resolved");
  });

  it("two syncs at the same moment still make one alert", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 1, "opening");
    await Promise.all(Array.from({ length: 5 }, () => sync(ahmed, product)));
    expect(await alertsOf(product)).toHaveLength(1);
  });

  it("another shop's product looks like one that doesn't exist", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 1, "opening");
    const res = await sync(mona, product);
    expect(res.status).toBe(404);
    expect(await alertsOf(product)).toHaveLength(0);
  });

  it("visitors can't call it", async () => {
    const product = await newProduct(shopA, 5);
    const res = await asUser(null, "POST", "rpc/sync_stock_alert", {
      p_product_id: product,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("the low-stock list (open_stock_alerts): visitors cannot call it", async () => {
    const res = await asUser(null, "POST", "rpc/open_stock_alerts", {
      p_shop_id: shopA,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("the low-stock list: another shop's owner gets an empty list", async () => {
    const product = await newProduct(shopA, 5);
    await sync(ahmed, product);
    const mine = await asUser(ahmed, "POST", "rpc/open_stock_alerts", {
      p_shop_id: shopA,
    });
    expect(rowsOf(mine).map((r) => r.product_id)).toContain(product);
    const theirs = await asUser(mona, "POST", "rpc/open_stock_alerts", {
      p_shop_id: shopA,
    });
    expect(theirs.status).toBe(200);
    expect(rowsOf(theirs)).toEqual([]);
  });
});

describe("stock_alerts table: read by members, written by nobody", () => {
  it("members read their own shop's alerts only", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 1, "opening");
    await sync(ahmed, product);

    const own = rowsOf(
      await asUser(karim, "GET", `stock_alerts?product_id=eq.${product}`),
    );
    expect(own).toHaveLength(1);
    const other = rowsOf(
      await asUser(mona, "GET", `stock_alerts?product_id=eq.${product}`),
    );
    expect(other).toHaveLength(0);
  });

  it("nobody inserts, updates or deletes directly", async () => {
    const product = await newProduct(shopA, 5);
    await move(shopA, product, 1, "opening");
    await sync(ahmed, product);
    const [alert] = await openAlerts(product);

    const insert = await asUser(
      ahmed,
      "POST",
      "stock_alerts",
      { shop_id: shopA, product_id: product, level: 0, min_stock: 5 },
      "return=minimal",
    );
    expect(insert.status).toBeGreaterThanOrEqual(400);
    await asUser(
      ahmed,
      "PATCH",
      `stock_alerts?id=eq.${alert.id}`,
      { resolved_at: new Date().toISOString() },
      "return=minimal",
    );
    await asUser(
      ahmed,
      "DELETE",
      `stock_alerts?id=eq.${alert.id}`,
      undefined,
      "return=minimal",
    );
    expect(await openAlerts(product)).toHaveLength(1);
  });
});
