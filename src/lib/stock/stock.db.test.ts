import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-INV-3: the stock_movements ledger in the database itself, called through
// the API the way a (possibly hostile) user could call it.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;

async function newProduct(shopId: string) {
  const res = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: `Ledger ${run}`,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }[])[0].id;
}

// The database function every stock change goes through.
const adjust = (
  user: TestUser,
  productId: string,
  type: string,
  qty: number,
  reason: string | null = null,
) =>
  asUser(user, "POST", "rpc/adjust_stock", {
    p_product_id: productId,
    p_type: type,
    p_qty: qty,
    p_reason: reason,
    p_note: null,
  });

const onHand = async (user: TestUser, productId: string) =>
  (await asUser(user, "POST", "rpc/stock_on_hand", { p_product_id: productId }))
    .body;

const movementsOf = async (productId: string) =>
  rowsOf(await asAdmin("GET", `stock_movements?product_id=eq.${productId}`));

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["ahmed", "hoda", "karim", "mona"].map((n) =>
      createUser(`stock-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Stock rules A ${run}` },
    { name: `Stock rules B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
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

describe("stock_movements: who may change stock", () => {
  it("owner and manager may; the movement records who did it", async () => {
    const id = await newProduct(shopA);
    expect((await adjust(ahmed, id, "opening", 20)).status).toBe(200);
    expect((await adjust(hoda, id, "adjustment", -2, "count")).status).toBe(
      200,
    );
    const rows = await movementsOf(id);
    expect(rows.map((r) => r.created_by).sort()).toEqual(
      [ahmed.id, hoda.id].sort(),
    );
    expect(rows.every((r) => r.shop_id === shopA)).toBe(true);
    expect(await onHand(karim, id)).toBe(18);
  });

  it("a cashier may not (no sale, no stock change) but sees on hand", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 5);
    const res = await adjust(karim, id, "adjustment", -5, "lost");
    expect(res.status).toBe(403);
    expect(await movementsOf(id)).toHaveLength(1);
    expect(await onHand(karim, id)).toBe(5);
  });

  it("only opening and adjustment go through adjust_stock", async () => {
    const id = await newProduct(shopA);
    for (const type of ["sale", "purchase", "returned", "nonsense"]) {
      const res = await adjust(ahmed, id, type, 1);
      expect(res.status, type).toBe(400);
    }
    expect(await movementsOf(id)).toHaveLength(0);
  });

  it("another shop's owner can't change, see or count this product's stock", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 7);
    expect((await adjust(mona, id, "adjustment", -7, "lost")).status).toBe(404);
    expect(await onHand(mona, id)).toBe(0);
    // Named columns: created_by_name is not selectable (T-UX-3), so `*`
    // would be refused for everyone and prove nothing about RLS.
    const direct = await asUser(
      mona,
      "GET",
      `stock_movements?product_id=eq.${id}&select=id,qty`,
    );
    expect(direct.status).toBe(200);
    expect(rowsOf(direct)).toEqual([]);
    expect(
      (await asUser(mona, "POST", "rpc/stock_history", { p_product_id: id }))
        .body,
    ).toEqual([]);
    expect(await movementsOf(id)).toHaveLength(1);
  });

  it("logged-out visitors can't call the functions", async () => {
    const id = await newProduct(shopA);
    expect((await adjust(null as never, id, "opening", 1)).status).toBe(401);
  });
});

describe("stock_movements: insert-only ledger", () => {
  it("nobody can update or delete a movement, not even the owner", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 3);
    const update = await asUser(
      ahmed,
      "PATCH",
      `stock_movements?product_id=eq.${id}`,
      { qty: 300 },
      "return=minimal",
    );
    expect(update.status).toBe(403);
    const del = await asUser(
      ahmed,
      "DELETE",
      `stock_movements?product_id=eq.${id}`,
      undefined,
      "return=minimal",
    );
    expect(del.status).toBe(403);
    expect((await movementsOf(id)).map((r) => Number(r.qty))).toEqual([3]);
  });

  it("nobody can insert directly (it would skip the below-zero check)", async () => {
    const id = await newProduct(shopA);
    const res = await asUser(
      ahmed,
      "POST",
      "stock_movements",
      { shop_id: shopA, product_id: id, type: "opening", qty: -50 },
      "return=minimal",
    );
    expect(res.status).toBe(403);
    expect(await movementsOf(id)).toHaveLength(0);
  });
});

describe("stock_movements: the rules", () => {
  it("an adjustment without a reason is refused", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 10);
    const res = await adjust(ahmed, id, "adjustment", -1, null);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("stock_reason_required");
    expect(await onHand(ahmed, id)).toBe(10);
  });

  it("two removals at the same moment can't take stock below zero", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 20);
    const results = await Promise.all([
      adjust(ahmed, id, "adjustment", -15, "lost"),
      adjust(hoda, id, "adjustment", -15, "damaged"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await onHand(ahmed, id)).toBe(5);
  });

  it("history shows each movement with the user's name, newest first", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 20);
    await adjust(hoda, id, "adjustment", -3, "damaged");
    const history =
      // The owner: a cashier sees first names only, no emails (T-UX-3,
      // history-names.db.test.ts).
      (await asUser(ahmed, "POST", "rpc/stock_history", { p_product_id: id }))
        .body as Record<string, unknown>[];
    expect(history.map((h) => [h.type, h.reason, Number(h.qty)])).toEqual([
      ["adjustment", "damaged", -3],
      ["opening", null, 20],
    ]);
    // createUser sets no full name; the email is always there.
    expect(history.map((h) => [h.user_name, h.user_email])).toEqual([
      [null, hoda.email],
      [null, ahmed.email],
    ]);
  });

  it('"NaN" sent straight to the API is refused (it would break the sum forever)', async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 4);
    const res = await asUser(ahmed, "POST", "rpc/adjust_stock", {
      p_product_id: id,
      p_type: "adjustment",
      p_qty: "NaN",
      p_reason: "count",
      p_note: null,
    });
    expect(res.status).toBe(400);
    expect(await onHand(ahmed, id)).toBe(4);
  });

  it("history always shows the real email, even if a user renames themself", async () => {
    const id = await newProduct(shopA);
    await adjust(ahmed, id, "opening", 9);
    // Anyone can change their own full_name (auth.updateUser), so Hoda
    // pretends to be Ahmed before taking stock out.
    await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
      method: "PUT",
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        Authorization: `Bearer ${hoda.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data: { full_name: "Ahmed (owner)" } }),
    });
    await adjust(hoda, id, "adjustment", -9, "lost");
    const [latest] = (
      await asUser(ahmed, "POST", "rpc/stock_history", { p_product_id: id })
    ).body as Record<string, unknown>[];
    expect(latest.user_name).toBe("Ahmed (owner)");
    expect(latest.user_email).toBe(hoda.email);
  });

  it("a product whose unit changed from kg to piece can still go back to 0", async () => {
    const res = await asAdmin("POST", "products", {
      shop_id: shopA,
      name_en: `Unit change ${run}`,
      unit: "kg",
    });
    const id = (res.body as { id: string }[])[0].id;
    await adjust(ahmed, id, "opening", 2.5);
    await asAdmin("PATCH", `products?id=eq.${id}`, { unit: "piece" });
    // Taking 1 out would leave 1.5 pieces: refused ...
    expect((await adjust(ahmed, id, "adjustment", -1, "count")).status).toBe(
      400,
    );
    // ... but bringing it to a whole number (here 0) works.
    expect((await adjust(ahmed, id, "adjustment", -2.5, "count")).status).toBe(
      200,
    );
    expect(await onHand(ahmed, id)).toBe(0);
  });
});
