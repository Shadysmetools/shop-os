import { describe, expect, it, vi } from "vitest";

import { runTool, toolDefinitions, type ToolDb } from "./tools";

// T-AI-3: the assistant's tools, with a fake database. The real one is in
// tools.db.test.ts (same numbers as the REP-1 report functions).

const shop = {
  name: "Ahmed Mobile",
  currency: "EGP",
  timezone: "Africa/Cairo",
  today: "2026-12-29",
};

function fakeDb(rows: Record<string, unknown[]> = {}) {
  const call = vi.fn(async (fn: string) =>
    fn === "ai_shop" ? [shop] : (rows[fn] ?? []),
  );
  const db: ToolDb = { call };
  return { db, call };
}
const ctx = (db: ToolDb) => ({ telegramUserId: "42", db });

describe("the tool list", () => {
  it("has the five tools, each with a strict schema and no shop", () => {
    expect(toolDefinitions.map((t) => t.name).sort()).toEqual([
      "find_product",
      "low_stock",
      "receivables",
      "sales_summary",
      "top_products",
    ]);
    for (const tool of toolDefinitions) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.input_schema.type).toBe("object");
      expect(tool.input_schema.additionalProperties).toBe(false);
      const fields = Object.keys(tool.input_schema.properties as object);
      expect(fields.join()).not.toMatch(/shop/i);
    }
  });

  it("the schemas stay short (they go to Claude with every question)", () => {
    expect(JSON.stringify(toolDefinitions).length).toBeLessThan(2500);
  });

  it("a shop_id from the model is refused, not used", async () => {
    const { db, call } = fakeDb();
    expect(
      await runTool(
        "receivables",
        { limit: 5, shop_id: "other-shop" },
        ctx(db),
      ),
    ).toEqual({
      ok: false,
      error: "invalid_input",
    });
    expect(call).not.toHaveBeenCalled();
  });

  it("an unknown tool or bad input is refused before the database", async () => {
    const { db, call } = fakeDb();
    expect(await runTool("delete_everything", {}, ctx(db))).toEqual({
      ok: false,
      error: "unknown_tool",
    });
    for (const input of [
      { from: "2026-12-29", to: "2026-12-01", group_by: "total" }, // backwards
      { from: "2025-01-01", to: "2026-12-29", group_by: "total" }, // over a year
      { from: "29/12/2026", to: "2026-12-29", group_by: "total" },
      { from: "2026-02-30", to: "2026-03-01", group_by: "total" }, // no such day
      { from: "2026-12-01", to: "2026-12-29", group_by: "everything" },
    ])
      expect(await runTool("sales_summary", input, ctx(db))).toEqual({
        ok: false,
        error: "invalid_input",
      });
    expect(call).not.toHaveBeenCalled();
  });
});

describe("every call", () => {
  it("names the Telegram user only (the database finds the shop), with GET-only calls", async () => {
    const { db, call } = fakeDb({ ai_receivables: [] });
    await runTool("receivables", { limit: 3 }, ctx(db));
    for (const [, args] of call.mock.calls as unknown as [
      string,
      Record<string, unknown>,
    ][]) {
      expect(args.p_telegram_user_id).toBe("42");
      expect(Object.keys(args).join()).not.toMatch(/shop/);
    }
  });

  it("not linked any more: ok false, not_linked", async () => {
    const db: ToolDb = {
      call: vi.fn().mockRejectedValue(new Error("ai_not_linked")),
    };
    expect(await runTool("low_stock", {}, ctx(db))).toEqual({
      ok: false,
      error: "not_linked",
    });
  });

  it("any other database error: failed, and no message text leaks", async () => {
    const db: ToolDb = {
      call: vi.fn().mockRejectedValue(new Error("connection lost")),
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runTool("low_stock", {}, ctx(db))).toEqual({
      ok: false,
      error: "failed",
    });
    log.mockRestore();
  });
});

describe("results", () => {
  it("sales_summary: money as plain amounts in the shop's currency", async () => {
    const { db } = fakeDb({
      ai_sales_summary: [
        {
          key: "total",
          label: "Total",
          label_ar: "الإجمالي",
          sales: 435000,
          cost: 300000,
          profit: 135000,
          margin_pct: 31.03,
          invoices: 12,
        },
      ],
    });
    const out = await runTool(
      "sales_summary",
      { from: "2026-12-29", to: "2026-12-29", group_by: "total" },
      ctx(db),
    );
    expect(out).toEqual({
      ok: true,
      result: {
        from: "2026-12-29",
        to: "2026-12-29",
        currency: "EGP",
        rows: [
          {
            name: "Total",
            name_ar: "الإجمالي",
            sales: "4350.00",
            profit: "1350.00",
            margin_pct: 31.03,
            invoices: 12,
          },
        ],
      },
    });
  });

  it("receivables: the total, how many owe, and the top ones", async () => {
    const { db } = fakeDb({
      ai_receivables: [
        {
          contact_id: "c1",
          name: "Mahmoud",
          balance: 120000,
          oldest_unpaid_days: 40,
          total_balance: 200000,
          debtors: 3,
        },
        {
          contact_id: "c2",
          name: "Samir",
          balance: 50000,
          oldest_unpaid_days: 5,
          total_balance: 200000,
          debtors: 3,
        },
      ],
    });
    expect(await runTool("receivables", { limit: 2 }, ctx(db))).toEqual({
      ok: true,
      result: {
        currency: "EGP",
        total_owed: "2000.00",
        debtors: 3,
        top: [
          { name: "Mahmoud", owes: "1200.00", oldest_unpaid_days: 40 },
          { name: "Samir", owes: "500.00", oldest_unpaid_days: 5 },
        ],
      },
    });
  });

  it("low_stock: how many, and the first ones", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      product_id: `p${i}`,
      name_ar: `منتج ${i}`,
      name_en: `Product ${i}`,
      unit: "piece",
      on_hand: 1,
      min_stock: 5,
      since: "2026-12-01T00:00:00Z",
    }));
    const out = await runTool(
      "low_stock",
      { limit: 3 },
      ctx(fakeDb({ ai_low_stock: rows }).db),
    );
    expect(out.ok && out.result).toEqual({
      count: 30,
      items: [0, 1, 2].map((i) => ({
        name: `Product ${i}`,
        name_ar: `منتج ${i}`,
        on_hand: 1,
        min_stock: 5,
        unit: "piece",
      })),
    });
  });

  it("never over 2 KB, even with long names: rows are dropped and counted", async () => {
    const long = "x".repeat(500);
    const rows = Array.from({ length: 30 }, (_, i) => ({
      product_id: `p${i}`,
      name_ar: long,
      name_en: long,
      unit: "piece",
      on_hand: 1,
      min_stock: 5,
      since: "2026-12-01T00:00:00Z",
    }));
    const out = await runTool(
      "low_stock",
      { limit: 20 },
      ctx(fakeDb({ ai_low_stock: rows }).db),
    );
    expect(out.ok).toBe(true);
    const result = (out.ok && out.result) as {
      count: number;
      items: unknown[];
      more?: number;
    };
    expect(
      new TextEncoder().encode(JSON.stringify(result)).length,
    ).toBeLessThan(2048);
    expect(result.count).toBe(30);
    expect(result.items.length + (result.more ?? 0)).toBe(20);
    expect(result.more).toBeGreaterThan(0);
  });
});
