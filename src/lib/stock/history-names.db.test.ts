import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-UX-3: who made each stock change.
// - The name is copied onto the stock line when it is written, so it still
//   shows after the account is deleted.
// - A cashier sees first names only, never an email; owners and managers
//   see the full name and the email (decided by Shady 2026-12-08).
// stock_history decides, so the browser never receives what it shouldn't.
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser, manager: TestUser, cashier: TestUser, leaver: TestUser;
let shopId: string, productId: string;
const deleted: string[] = [];

type HistoryRow = {
  user_name: string | null;
  user_email: string | null;
  user_deleted: boolean;
};
const historyAs = async (user: TestUser) => {
  const res = await asUser(user, "POST", "rpc/stock_history", {
    p_product_id: productId,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as HistoryRow[];
};
const adjust = (user: TestUser, qty: number) =>
  asUser(user, "POST", "rpc/adjust_stock", {
    p_product_id: productId,
    p_type: "adjustment",
    p_qty: qty,
    p_reason: "count",
    p_note: null,
  });

beforeAll(async () => {
  [owner, manager, cashier, leaver] = await Promise.all([
    createUser(`names-${run}-owner@example.com`, "Ahmed Saad"),
    createUser(`names-${run}-manager@example.com`, "Hoda Ali"),
    createUser(`names-${run}-cashier@example.com`, "Karim Nabil"),
    createUser(`names-${run}-leaver@example.com`, "Samir Fathy Hassan"),
  ]);
  const shops = await asAdmin("POST", "shops", { name: `Names ${run}` });
  shopId = (shops.body as { id: string }[])[0].id;
  await asAdmin("POST", "shop_members", [
    { shop_id: shopId, user_id: owner.id, role: "owner" },
    { shop_id: shopId, user_id: manager.id, role: "manager" },
    { shop_id: shopId, user_id: cashier.id, role: "cashier" },
    { shop_id: shopId, user_id: leaver.id, role: "manager" },
  ]);
  const product = await asAdmin("POST", "products", {
    shop_id: shopId,
    name_en: `Names ${run}`,
  });
  productId = (product.body as { id: string }[])[0].id;

  // The leaver adds the opening stock, then their account is deleted.
  expect(
    (
      await asUser(leaver, "POST", "rpc/adjust_stock", {
        p_product_id: productId,
        p_type: "opening",
        p_qty: 10,
        p_reason: null,
        p_note: null,
      })
    ).status,
  ).toBe(200);
  expect((await adjust(owner, -1)).status).toBe(200);
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=eq.${shopId}`);
  for (const user of [owner, manager, cashier, leaver])
    if (!deleted.includes(user.id)) await deleteUser(user.id);
});

describe("the name is copied onto the stock line", () => {
  it("when it is written, from the account's name", async () => {
    const lines = rowsOf(
      await asAdmin(
        "GET",
        `stock_movements?product_id=eq.${productId}&select=created_by_name,qty&order=created_at`,
      ),
    );
    expect(lines).toEqual([
      { created_by_name: "Samir Fathy Hassan", qty: 10 },
      { created_by_name: "Ahmed Saad", qty: -1 },
    ]);
  });

  it("nobody can write someone else's name: the trigger always sets it", async () => {
    // The API has no insert rule for stock lines at all; this is the
    // database's own guarantee, tested as the admin (who skips RLS).
    const res = await asAdmin("POST", "stock_movements", {
      shop_id: shopId,
      product_id: productId,
      qty: 1,
      type: "adjustment",
      reason: "count",
      created_by: owner.id,
      created_by_name: "Someone Else",
    });
    expect(res.status).toBe(201);
    const [line] = res.body as { created_by_name: string }[];
    expect(line.created_by_name).toBe("Ahmed Saad");
    await adjust(owner, -1); // keep on hand tidy for the other tests
  });

  it("the name still shows after the account is deleted", async () => {
    await deleteUser(leaver.id);
    deleted.push(leaver.id);
    const rows = await historyAs(owner);
    const opening = rows.at(-1)!;
    expect(opening).toMatchObject({
      user_name: "Samir Fathy Hassan",
      user_email: null,
      user_deleted: true,
    });
  });
});

describe("who sees what", () => {
  it("owner and manager: full name and email", async () => {
    for (const viewer of [owner, manager]) {
      const rows = await historyAs(viewer);
      expect(rows[0]).toMatchObject({
        user_name: "Ahmed Saad",
        user_email: owner.email,
        user_deleted: false,
      });
    }
  });

  it("cashier: first name only, never an email", async () => {
    const rows = await historyAs(cashier);
    expect(rows.map((r) => r.user_name)).toContain("Ahmed");
    expect(rows.map((r) => r.user_name)).toContain("Samir");
    expect(rows.every((r) => r.user_email === null)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("Saad");
    expect(JSON.stringify(rows)).not.toContain("@");
  });
});

describe("the full name can't be read around stock_history", () => {
  it("a cashier reading the stock lines directly can't ask for created_by_name", async () => {
    const res = await asUser(
      cashier,
      "GET",
      `stock_movements?product_id=eq.${productId}&select=created_by_name`,
    );
    expect(res.status).not.toBe(200);
    expect(JSON.stringify(res.body)).not.toContain("Saad");
  });

  it("the other columns still read as before (RLS: my shop)", async () => {
    const res = await asUser(
      cashier,
      "GET",
      `stock_movements?product_id=eq.${productId}&select=id,qty,type`,
    );
    expect(res.status).toBe(200);
    expect(rowsOf(res).length).toBeGreaterThan(0);
  });
});

describe("edge cases", () => {
  it("a name with an unusual space (no-break) is still cut to the first name for a cashier", async () => {
    const nbsp = String.fromCodePoint(0xa0);
    const nour = await createUser(
      `names-${run}-nour@example.com`,
      `Nour${nbsp}Hassan`,
    );
    await asAdmin("POST", "shop_members", {
      shop_id: shopId,
      user_id: nour.id,
      role: "manager",
    });
    expect((await adjust(nour, 1)).status).toBe(200);
    const rows = await historyAs(cashier);
    expect(rows[0].user_name).toBe("Nour");
    expect(JSON.stringify(rows)).not.toContain("Hassan");
    await adjust(owner, -1);
    await asAdmin("DELETE", `shop_members?user_id=eq.${nour.id}`);
    await deleteUser(nour.id);
    deleted.push(nour.id);
  });

  it("a line with no person at all (a system line) is not 'deleted'", async () => {
    const res = await asAdmin("POST", "stock_movements", {
      shop_id: shopId,
      product_id: productId,
      qty: 1,
      type: "adjustment",
      reason: "count",
    });
    expect(res.status).toBe(201);
    const rows = await historyAs(owner);
    expect(rows[0]).toMatchObject({ user_name: null, user_deleted: false });
    await adjust(owner, -1);
  });
});
