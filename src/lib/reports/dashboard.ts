import { addDays, lastDays } from "./report-dates";
import type {
  Receivables,
  ReportsRepository,
  SummaryRow,
  TopProduct,
} from "./reports-repository";

// T-REP-2: everything the owner dashboard shows, asked for at once (the
// numbers come from the report functions, so they equal the reports).
export type Dashboard = {
  today: SummaryRow;
  yesterday: SummaryRow;
  /** The 7 days up to today, oldest first; a day with no sales is 0. */
  week: { day: string; sales: number }[];
  /** Today's sales and profit per product: the list behind those cards. */
  byProduct: SummaryRow[];
  /** Today's top 5 by quantity (only what sold more than came back). */
  top: TopProduct[];
  /** Who owes the shop; null on a cashier's own dashboard (not their sales). */
  receivables: Receivables | null;
};

export async function loadDashboard(
  reports: ReportsRepository,
  shopId: string,
  today: string,
  // T-REP-3 (D4): a cashier's own dashboard. The report functions already
  // give a cashier only their own sales; who owes the shop is left out.
  { mine = false }: { mine?: boolean } = {},
): Promise<Dashboard> {
  const yesterday = addDays(today, -1);
  const days = lastDays(today, 7);
  const [[todayRow], [yesterdayRow], byDay, byProduct, top, receivables] =
    await Promise.all([
      reports.salesSummary(shopId, { from: today, to: today }),
      reports.salesSummary(shopId, { from: yesterday, to: yesterday }),
      reports.salesSummary(shopId, {
        from: days[0],
        to: today,
        groupBy: "day",
      }),
      reports.salesSummary(shopId, {
        from: today,
        to: today,
        groupBy: "product",
      }),
      reports.topProducts(shopId, {
        from: today,
        to: today,
        sort: "qty",
        limit: 5,
      }),
      mine ? null : reports.receivables(shopId, 5),
    ]);
  const salesOn = new Map(byDay.map((r) => [r.key, r.sales]));
  return {
    today: todayRow,
    yesterday: yesterdayRow,
    week: days.map((day) => ({ day, sales: salesOn.get(day) ?? 0 })),
    byProduct,
    // An owner or manager can always sort by quantity. Biggest first, so a
    // product that only came back today (0 or less) is last: leave it out.
    top: top.ok ? top.rows.filter((p) => p.qty > 0) : [],
    receivables,
  };
}
