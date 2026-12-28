import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  AlertSync,
  OpenAlert,
  StockAlertRepository,
} from "./stock-alert-repository";

// T-INV-4: the real StockAlertRepository, the only code that touches the
// stock_alerts table. It never writes to it: sync calls the database
// function sync_stock_alert, which locks the product, checks you belong to
// its shop and applies the low-stock rule. Give it a client logged in as
// the user: RLS applies to the table, and open_stock_alerts (security
// definer since T-REP-5) checks membership itself.

// A row of open_stock_alerts (migration 20261210090000).
type AlertRow = {
  product_id: string;
  name_ar: string | null;
  name_en: string | null;
  unit: string;
  on_hand: number | string; // numeric may come back as a string
  min_stock: number | string;
  since: string;
};

const results: AlertSync[] = ["opened", "resolved", "unchanged"];

export class SupabaseStockAlertRepository implements StockAlertRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async sync(productId: string): Promise<AlertSync> {
    const { data, error } = await this.supabase.rpc("sync_stock_alert", {
      p_product_id: productId,
    });
    // PT404: no such product, or not your shop. 22P02: not a uuid.
    if (error?.code === "PT404" || error?.code === "22P02") return "notFound";
    if (error) throw error;
    if (!results.includes(data)) throw new Error(`sync_stock_alert: ${data}`);
    return data as AlertSync;
  }

  async listOpen(shopId: string): Promise<OpenAlert[]> {
    const { data, error } = await this.supabase.rpc("open_stock_alerts", {
      p_shop_id: shopId,
    });
    if (error) throw error;
    return (data as AlertRow[]).map((row) => ({
      productId: row.product_id,
      nameAr: row.name_ar,
      nameEn: row.name_en,
      unit: row.unit,
      onHand: Number(row.on_hand),
      minStock: Number(row.min_stock),
      since: new Date(row.since),
    }));
  }

  async countOpen(shopId: string): Promise<number> {
    // The same function as the list, so the badge and the page agree.
    // head: true asks only for the count, no rows.
    const { count, error } = await this.supabase.rpc(
      "open_stock_alerts",
      { p_shop_id: shopId },
      { head: true, count: "exact" },
    );
    if (error) throw error;
    return count ?? 0;
  }
}
