import { describe, expect, it } from "vitest";

import { loadDashboard } from "./dashboard";
import type {
  ReportGroup,
  ReportsRepository,
  SummaryRow,
} from "./reports-repository";

// T-REP-2: what the owner dashboard asks for, and how it fills the gaps.
const row = (over: Partial<SummaryRow> = {}): SummaryRow => ({
  key: "total",
  label: null,
  labelAr: null,
  sales: 0,
  cost: 0,
  profit: 0,
  marginPct: null,
  invoices: 0,
  ...over,
});

function fakeReports() {
  const calls: string[] = [];
  const repo: ReportsRepository = {
    async salesSummary(shopId, { from, to, groupBy = "total" }) {
      calls.push(`summary ${shopId} ${from} ${to} ${groupBy}`);
      const by: Record<ReportGroup, SummaryRow[]> = {
        total: [
          from === "2026-11-10"
            ? row({ sales: 60000, cost: 33000, profit: 27000, invoices: 3 })
            : row({ sales: 50000, invoices: 2 }),
        ],
        // Sales on 2 of the 7 days only.
        day: [
          row({ key: "2026-11-05", sales: 30000, invoices: 1 }),
          row({ key: "2026-11-10", sales: 60000, invoices: 3 }),
        ],
        product: [
          row({ key: "p1", label: "Tea", labelAr: "شاي", sales: 60000 }),
        ],
        category: [],
        seller: [],
      };
      return by[groupBy];
    },
    async topProducts(shopId, { from, to, sort, limit }) {
      calls.push(`top ${shopId} ${from} ${to} ${sort} ${limit}`);
      const p = (productId: string, qty: number) => ({
        productId,
        nameAr: null,
        nameEn: productId,
        qty,
        sales: qty * 1000,
        profit: null,
      });
      // Tea sold; Rice sold and all brought back; Salt only came back.
      return { ok: true, rows: [p("tea", 2), p("rice", 0), p("salt", -1)] };
    },
    async receivables(shopId, limit) {
      calls.push(`receivables ${shopId} ${limit}`);
      return { total: 0, debtors: 0, rows: [] };
    },
  };
  return { repo, calls };
}

describe("loadDashboard", () => {
  it("today, yesterday, the 7 days, today's products, top 5 and who owes", async () => {
    const { repo, calls } = fakeReports();
    const data = await loadDashboard(repo, "shop-1", "2026-11-10");

    expect(calls.sort()).toEqual(
      [
        "summary shop-1 2026-11-10 2026-11-10 total",
        "summary shop-1 2026-11-09 2026-11-09 total",
        "summary shop-1 2026-11-04 2026-11-10 day",
        "summary shop-1 2026-11-10 2026-11-10 product",
        "top shop-1 2026-11-10 2026-11-10 qty 5",
        "receivables shop-1 5",
      ].sort(),
    );
    expect(data.today.sales).toBe(60000);
    expect(data.yesterday.sales).toBe(50000);
    expect(data.byProduct.map((p) => p.labelAr)).toEqual(["شاي"]);
  });

  it("a cashier's own dashboard (D4): no receivables, nobody else's", async () => {
    const { repo, calls } = fakeReports();
    const data = await loadDashboard(repo, "shop-1", "2026-11-10", {
      mine: true,
    });
    expect(calls.some((c) => c.startsWith("receivables"))).toBe(false);
    expect(data.receivables).toBeNull();
    // The sales themselves are filtered by the database (report functions).
    expect(data.today.sales).toBe(60000);
  });

  it("top products: only what was sold, not what only came back", async () => {
    const { repo } = fakeReports();
    const { top } = await loadDashboard(repo, "shop-1", "2026-11-10");
    expect(top.map((p) => p.productId)).toEqual(["tea"]);
  });

  it("every one of the 7 days is there, a day with no sales as 0", async () => {
    const { repo } = fakeReports();
    const { week } = await loadDashboard(repo, "shop-1", "2026-11-10");
    expect(week).toEqual([
      { day: "2026-11-04", sales: 0 },
      { day: "2026-11-05", sales: 30000 },
      { day: "2026-11-06", sales: 0 },
      { day: "2026-11-07", sales: 0 },
      { day: "2026-11-08", sales: 0 },
      { day: "2026-11-09", sales: 0 },
      { day: "2026-11-10", sales: 60000 },
    ]);
  });

  it("asks for everything at once, not one after the other", async () => {
    let waiting = 0;
    let most = 0;
    const slow = async <T>(value: T) => {
      waiting++;
      most = Math.max(most, waiting);
      await new Promise((r) => setTimeout(r, 5));
      waiting--;
      return value;
    };
    const { repo } = fakeReports();
    const parallel: ReportsRepository = {
      salesSummary: (...a) => repo.salesSummary(...a).then(slow),
      topProducts: (...a) => repo.topProducts(...a).then(slow),
      receivables: (...a) => repo.receivables(...a).then(slow),
    };
    await loadDashboard(parallel, "shop-1", "2026-11-10");
    expect(most).toBe(6);
  });
});
