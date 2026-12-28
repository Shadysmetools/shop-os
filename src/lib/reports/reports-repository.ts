// T-REP-1: the report numbers (PRD 06). One repository for the dashboard,
// the exports and the AI tools: every number comes from the same database
// functions (supabase/migrations/20270106090000_report_functions.sql).
// Money in piastres. Days are YYYY-MM-DD in the shop's time zone, both ends
// included. A cashier gets only their own sales, and null for cost and profit.

export const reportGroups = [
  "total",
  "day",
  "product",
  "category",
  "seller",
] as const;
export type ReportGroup = (typeof reportGroups)[number];

export type ReportRange = { from: string; to: string };

export type SummaryRow = {
  key: string | null; // "total", a day, or the product/category/seller id
  label: string | null; // its name, English first (null for total and day)
  labelAr: string | null; // its name, Arabic first
  sales: number;
  cost: number | null;
  profit: number | null;
  marginPct: number | null; // profit / sales × 100; null with no sales
  invoices: number;
};

export type TopProduct = {
  productId: string;
  nameAr: string | null;
  nameEn: string | null;
  qty: number; // sold minus returned
  sales: number;
  profit: number | null;
};
export type TopProductsResult =
  { ok: true; rows: TopProduct[] } | { ok: false; error: "notAllowed" }; // a cashier asked to sort by profit

export type Debtor = {
  contactId: string;
  name: string;
  balance: number;
  oldestUnpaidDays: number;
};
export type Receivables = { total: number; debtors: number; rows: Debtor[] };

export interface ReportsRepository {
  salesSummary(
    shopId: string,
    range: ReportRange & { groupBy?: ReportGroup },
  ): Promise<SummaryRow[]>;
  topProducts(
    shopId: string,
    range: ReportRange & { sort?: "qty" | "profit"; limit?: number },
  ): Promise<TopProductsResult>;
  receivables(shopId: string, limit?: number): Promise<Receivables>;
}
