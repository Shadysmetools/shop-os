import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  findUserByEmail,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { SupabasePurchaseRepository } from "../supabase-purchase-repository";
import { WeightedAverageCosting, type CostInput } from "./costing";
import { SupabaseCostHistory } from "./cost-history";

// T-PUR-3: receiving goods updates the product's cost (weighted average) in
// the same transaction, and every cost change is kept with what caused it.
//   shop A: Ahmed (owner), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string, nile: string;

const clientOf = (user: TestUser) =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${user.token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
const repo = () => new SupabasePurchaseRepository(clientOf(ahmed));
async function insert(table: string, row: object) {
  const res = await asAdmin("POST", table, row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0];
}
const costOf = async (product: string) =>
  Number(
    rowsOf(
      await asAdmin(
        "GET",
        `product_costs?product_id=eq.${product}&select=cost_price`,
      ),
    )[0].cost_price,
  );

/** A product with this much on hand at this cost. */
async function product(onHand: number, cost: number, unit = "piece") {
  const id = (
    await insert("products", { shop_id: shopA, name_en: `P ${onHand}`, unit })
  ).id as string;
  await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, {
    cost_price: cost,
  });
  if (onHand !== 0)
    await insert("stock_movements", {
      shop_id: shopA,
      product_id: id,
      qty: onHand,
      type: "opening",
    });
  return id;
}
/** An order for it, sent, then this delivery. */
async function receive(productId: string, qty: number, unitCost: number) {
  const po = crypto.randomUUID();
  const lines = [{ productId, qty, unitCost }];
  expect(
    await repo().save(shopA, {
      id: po,
      supplierId: nile,
      expectedDate: null,
      lines,
    }),
  ).toEqual({ ok: true });
  expect(await repo().markSent(shopA, po)).toEqual({ ok: true });
  const receipt = crypto.randomUUID();
  expect(
    await repo().receive(shopA, { id: receipt, poId: po, lines, note: null }),
  ).toEqual({ ok: true });
  return { po, receipt };
}

beforeAll(async () => {
  [ahmed, karim, mona] = await Promise.all(
    ["Ahmed Samy", "Karim Nabil", "Mona Fathy"].map((name) =>
      createUser(
        `cost-${run}-${name.split(" ")[0].toLowerCase()}@example.com`,
        name,
      ),
    ),
  );
  const shops = rowsOf(
    await asAdmin("POST", "shops", [
      { name: `Cost A ${run}` },
      { name: `Cost B ${run}` },
    ]),
  );
  [shopA, shopB] = shops.map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  nile = (
    await insert("contacts", {
      shop_id: shopA,
      type: "supplier",
      name: "Nile",
      phone: "+201234500099",
    })
  ).id as string;
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("receiving updates the cost", () => {
  it("the ticket: 10 at 50 EGP + 10 at 60 EGP = 55 EGP", async () => {
    const id = await product(10, 5000);
    await receive(id, 10, 6000);
    expect(await costOf(id)).toBe(5500);
  });

  it("0 or less on hand: the new purchase price", async () => {
    for (const onHand of [0, -3]) {
      const id = await product(onHand, 5000);
      await receive(id, 10, 6000);
      expect(await costOf(id), String(onHand)).toBe(6000);
    }
  });

  it("gives the same answers as the app's WeightedAverageCosting", async () => {
    const cases: [CostInput, string][] = [
      [{ onHand: 30, oldCost: 1000, qtyIn: 10, costIn: 2000 }, "piece"],
      [{ onHand: 2.5, oldCost: 4000, qtyIn: 0.5, costIn: 10000 }, "kg"],
      [{ onHand: 1, oldCost: 100, qtyIn: 1, costIn: 101 }, "piece"], // .5 up
      [{ onHand: 2, oldCost: 100, qtyIn: 1, costIn: 101 }, "piece"], // .33 down
      [{ onHand: 0.001, oldCost: 1, qtyIn: 0.002, costIn: 2 }, "liter"],
      [{ onHand: 10, oldCost: 1000, qtyIn: 10, costIn: 0 }, "piece"],
    ];
    const strategy = new WeightedAverageCosting();
    for (const [input, unit] of cases) {
      const id = await product(input.onHand, input.oldCost, unit);
      await receive(id, input.qtyIn, input.costIn);
      expect(await costOf(id), JSON.stringify(input)).toBe(
        strategy.newCost(input),
      );
    }
  });
});

describe("the cost history", () => {
  it("each change, newest first, with the order that caused it or 'by hand'", async () => {
    const id = await product(10, 5000);
    const { po } = await receive(id, 10, 6000);
    // Then by hand, on the product form (product_costs, as the owner).
    await asUser(ahmed, "PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: 5800,
    });
    // The same cost again is no change.
    await asUser(ahmed, "PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: 5800,
    });

    const history = await new SupabaseCostHistory(clientOf(ahmed)).list(
      shopA,
      id,
    );
    expect(history).toEqual([
      {
        at: expect.any(String),
        oldCost: 5500,
        newCost: 5800,
        byName: "Ahmed Samy",
        order: null,
      },
      {
        at: expect.any(String),
        oldCost: 5000,
        newCost: 5500,
        byName: "Ahmed Samy",
        order: { id: po, number: expect.stringMatching(/^PO-\d{4}$/) },
      },
      // The starting cost (0 → 50.00, set right after the product was
      // made) is not a change.
    ]);
  });

  it("creating a product with a cost writes no history; the next change does", async () => {
    const res = await asUser(ahmed, "POST", "rpc/create_product", {
      p_shop_id: shopA,
      p_product: { name_en: `New ${run}`, unit: "piece" },
      p_cost: 4000,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const id = res.body as string;
    const history = new SupabaseCostHistory(clientOf(ahmed));
    expect(await costOf(id)).toBe(4000);
    expect(await history.list(shopA, id)).toEqual([]);

    await asUser(ahmed, "PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: 4200,
    });
    expect(await history.list(shopA, id)).toEqual([
      expect.objectContaining({ oldCost: 4000, newCost: 4200, order: null }),
    ]);
  });

  it("an account that changed a cost can still be deleted; its name stays", async () => {
    const hany = await createUser(`cost-${run}-hany@example.com`, "Hany Adel");
    await asAdmin("POST", "shop_members", {
      shop_id: shopA,
      user_id: hany.id,
      role: "manager",
    });
    const id = await product(1, 100);
    await asUser(hany, "PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: 300,
    });
    await deleteUser(hany.id);
    expect(await findUserByEmail(hany.email)).toBeFalsy();
    expect(
      await new SupabaseCostHistory(clientOf(ahmed)).list(shopA, id),
    ).toEqual([
      expect.objectContaining({
        oldCost: 100,
        newCost: 300,
        byName: "Hany Adel",
      }),
    ]);
  });

  it("a cashier and another shop see none of it", async () => {
    const id = await product(10, 5000);
    await receive(id, 10, 6000);
    for (const user of [karim, mona])
      expect(
        await new SupabaseCostHistory(clientOf(user)).list(shopA, id),
      ).toEqual([]);
  });

  it("nobody writes, changes or deletes it directly", async () => {
    const id = await product(1, 100);
    // A change to protect (the starting cost isn't one).
    await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: 200,
    });
    const row = `product_cost_changes?product_id=eq.${id}`;
    expect(rowsOf(await asAdmin("GET", row))).toHaveLength(1);
    expect(
      (
        await asUser(ahmed, "POST", "product_cost_changes", {
          shop_id: shopA,
          product_id: id,
          old_cost: 1,
          new_cost: 2,
        })
      ).status,
    ).toBe(403);
    expect((await asAdmin("PATCH", row, { new_cost: 7 })).status).toBe(400);
    expect((await asAdmin("DELETE", row)).status).toBe(400);
  });
});
