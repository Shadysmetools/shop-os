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

import { cairoToday } from "./report-dates";
import { SupabaseReportsRepository } from "./supabase-reports-repository";

// T-REP-1: the report functions through the API, with real sales made today
// by the quick sale. The exact math (discounts, returns, Cairo days) is in
// supabase/tests/reports.test.sql; here: who sees what.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)
//   shop B: Mona (owner)
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;
const today = cairoToday();

const reportsFor = (user: TestUser, pageSize?: number, calls = { count: 0 }) =>
  new SupabaseReportsRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${user.token}` },
          fetch: (...args: Parameters<typeof fetch>) => {
            calls.count++;
            return fetch(...args);
          },
        },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
    pageSize,
  );

async function insert(table: string, row: Record<string, unknown>) {
  const res = await asAdmin("POST", table, row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}

/** A product at `price`, costing `cost`, with plenty in stock. */
async function product(name: string, price: number, cost: number) {
  const id = await insert("products", {
    shop_id: shopA,
    name_en: name,
    sale_price: price,
    unit: "piece",
  });
  await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, {
    cost_price: cost,
  });
  await insert("stock_movements?select=id", {
    shop_id: shopA,
    product_id: id,
    qty: 100,
    type: "opening",
  });
  return id;
}

/** A quick sale by `user`: paid in cash, no customer. */
async function sell(
  user: TestUser,
  productId: string,
  qty: number,
  total: number,
) {
  const res = await asUser(user, "POST", "rpc/quick_sale", {
    p_shop_id: shopA,
    p_id: crypto.randomUUID(),
    p_lines: [{ product_id: productId, qty }],
    p_total: total,
  });
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
}

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["Ahmed Samy", "Hoda Adel", "Karim Nabil", "Mona Fathy"].map((name) =>
      createUser(
        `reports-${run}-${name.split(" ")[0].toLowerCase()}@example.com`,
        name,
      ),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Reports A ${run}` },
    { name: `Reports B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  // The PRD's example: 100, 200 and 300 with costs 60, 120 and 150.
  const tea = await product("Tea", 10000, 6000);
  const rice = await product("Rice", 10000, 6000);
  await sell(ahmed, tea, 1, 10000);
  await sell(hoda, rice, 2, 20000);
  await asAdmin("PATCH", `product_costs?product_id=eq.${tea}`, {
    cost_price: 5000,
  });
  await sell(karim, tea, 3, 30000);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("sales summary", () => {
  it("the owner and the manager see the day: 600 sold, 270 profit, 3 invoices", async () => {
    const day = {
      key: "total",
      label: null,
      labelAr: null,
      sales: 60000,
      cost: 33000,
      profit: 27000,
      marginPct: 45,
      invoices: 3,
    };
    for (const user of [ahmed, hoda])
      expect(
        await reportsFor(user).salesSummary(shopA, { from: today, to: today }),
      ).toEqual([day]);
  });

  it("by seller", async () => {
    const rows = await reportsFor(ahmed).salesSummary(shopA, {
      from: today,
      to: today,
      groupBy: "seller",
    });
    expect(rows.map((r) => [r.label, r.sales, r.invoices])).toEqual([
      ["Karim Nabil", 30000, 1],
      ["Hoda Adel", 20000, 1],
      ["Ahmed Samy", 10000, 1],
    ]);
  });

  it("reads past the API's row limit (max_rows), page by page, in order", async () => {
    // One row a page here; on the real API a page is max_rows (1000) rows.
    const calls = { count: 0 };
    const rows = await reportsFor(ahmed, 1, calls).salesSummary(shopA, {
      from: today,
      to: today,
      groupBy: "seller",
    });
    expect(rows.map((r) => r.label)).toEqual([
      "Karim Nabil",
      "Hoda Adel",
      "Ahmed Samy",
    ]);
    expect(calls.count).toBeGreaterThanOrEqual(3);
  });

  it("a cashier sees only their own sales, without cost or profit (D4, T-INV-8)", async () => {
    expect(
      await reportsFor(karim).salesSummary(shopA, { from: today, to: today }),
    ).toEqual([
      {
        key: "total",
        label: null,
        labelAr: null,
        sales: 30000,
        cost: null,
        profit: null,
        marginPct: null,
        invoices: 1,
      },
    ]);
    const bySeller = await reportsFor(karim).salesSummary(shopA, {
      from: today,
      to: today,
      groupBy: "seller",
    });
    expect(bySeller.map((r) => r.label)).toEqual(["Karim Nabil"]);
  });

  it("another shop's owner gets nothing", async () => {
    expect(
      await reportsFor(mona).salesSummary(shopA, { from: today, to: today }),
    ).toEqual([]);
  });

  it("a bad range or grouping is refused", async () => {
    const reports = reportsFor(ahmed);
    await expect(
      reports.salesSummary(shopA, { from: today, to: "2020-01-01" }),
    ).rejects.toThrow("report_range_invalid");
    await expect(
      reports.salesSummary(shopA, {
        from: today,
        to: today,
        groupBy: "week" as "day",
      }),
    ).rejects.toThrow("report_group_invalid");
  });

  it("logged out: refused", async () => {
    const res = await asUser(null, "POST", "rpc/report_sales_summary", {
      p_shop_id: shopA,
      p_from: today,
      p_to: today,
    });
    expect(res.status).toBe(401);
  });
});

describe("top products", () => {
  it("by quantity, and by profit for the owner", async () => {
    const reports = reportsFor(ahmed);
    const byQty = await reports.topProducts(shopA, { from: today, to: today });
    expect(byQty).toEqual({
      ok: true,
      rows: [
        expect.objectContaining({
          nameEn: "Tea",
          qty: 4,
          sales: 40000,
          profit: 19000,
        }),
        expect.objectContaining({
          nameEn: "Rice",
          qty: 2,
          sales: 20000,
          profit: 8000,
        }),
      ],
    });
    const byProfit = await reports.topProducts(shopA, {
      from: today,
      to: today,
      sort: "profit",
      limit: 1,
    });
    expect(byProfit.ok && byProfit.rows.map((r) => r.nameEn)).toEqual(["Tea"]);
  });

  it("a cashier: their own, no profit, and can't sort by it", async () => {
    const reports = reportsFor(karim);
    expect(
      await reports.topProducts(shopA, { from: today, to: today }),
    ).toEqual({
      ok: true,
      rows: [expect.objectContaining({ nameEn: "Tea", qty: 3, profit: null })],
    });
    expect(
      await reports.topProducts(shopA, {
        from: today,
        to: today,
        sort: "profit",
      }),
    ).toEqual({ ok: false, error: "notAllowed" });
  });
});

describe("receivables", () => {
  it("who owes, with the total; another shop gets nothing", async () => {
    const mahmoud = await insert("contacts", {
      shop_id: shopA,
      name: "Mahmoud",
      phone: `+2012${run.replace(/\D/g, "").padEnd(8, "1").slice(0, 8)}`,
    });
    await insert("contact_ledger?select=id", {
      shop_id: shopA,
      contact_id: mahmoud,
      amount: 25000,
      entry_type: "opening",
    });
    expect(await reportsFor(karim).receivables(shopA)).toEqual({
      total: 25000,
      debtors: 1,
      rows: [
        {
          contactId: mahmoud,
          name: "Mahmoud",
          balance: 25000,
          oldestUnpaidDays: 0,
        },
      ],
    });
    expect(await reportsFor(mona).receivables(shopA)).toEqual({
      total: 0,
      debtors: 0,
      rows: [],
    });
  });
});
