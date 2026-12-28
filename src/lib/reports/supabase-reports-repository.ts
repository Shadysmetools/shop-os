import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  ReportGroup,
  ReportRange,
  ReportsRepository,
  Receivables,
  SummaryRow,
  TopProductsResult,
} from "./reports-repository";

// T-REP-1: calls the report functions. They check who is asking (member,
// role, D4) themselves; a bad range or grouping throws (a bug in the caller).
const toNumber = (value: unknown) => (value === null ? null : Number(value));

export class SupabaseReportsRepository implements ReportsRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async salesSummary(
    shopId: string,
    { from, to, groupBy = "total" }: ReportRange & { groupBy?: ReportGroup },
  ): Promise<SummaryRow[]> {
    const { data, error } = await this.supabase.rpc("report_sales_summary", {
      p_shop_id: shopId,
      p_from: from,
      p_to: to,
      p_group_by: groupBy,
    });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map((row) => ({
      key: row.key as string | null,
      label: row.label as string | null,
      labelAr: row.label_ar as string | null,
      sales: Number(row.sales),
      cost: toNumber(row.cost),
      profit: toNumber(row.profit),
      marginPct: toNumber(row.margin_pct),
      invoices: Number(row.invoices),
    }));
  }

  async topProducts(
    shopId: string,
    {
      from,
      to,
      sort = "qty",
      limit = 10,
    }: ReportRange & { sort?: "qty" | "profit"; limit?: number },
  ): Promise<TopProductsResult> {
    const { data, error } = await this.supabase.rpc("report_top_products", {
      p_shop_id: shopId,
      p_from: from,
      p_to: to,
      p_sort: sort,
      p_limit: limit,
    });
    if (error?.message === "report_manager_only")
      return { ok: false, error: "notAllowed" };
    if (error) throw error;
    return {
      ok: true,
      rows: (data as Record<string, unknown>[]).map((row) => ({
        productId: row.product_id as string,
        nameAr: row.name_ar as string | null,
        nameEn: row.name_en as string | null,
        qty: Number(row.qty),
        sales: Number(row.sales),
        profit: toNumber(row.profit),
      })),
    };
  }

  async receivables(shopId: string, limit = 5): Promise<Receivables> {
    const { data, error } = await this.supabase.rpc("report_receivables", {
      p_shop_id: shopId,
      p_limit: limit,
    });
    if (error) throw error;
    const rows = data as Record<string, unknown>[];
    return {
      // Every row has the totals; none = nobody owes.
      total: rows.length ? Number(rows[0].total_balance) : 0,
      debtors: rows.length ? Number(rows[0].debtors) : 0,
      rows: rows.map((row) => ({
        contactId: row.contact_id as string,
        name: row.name as string,
        balance: Number(row.balance),
        oldestUnpaidDays: Number(row.oldest_unpaid_days),
      })),
    };
  }
}
