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
// the user, so RLS applies.

type AlertRow = {
  product_id: string;
  level: number | string; // numeric comes back as a string
  min_stock: number | string;
  created_at: string;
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
    const { data, error } = await this.supabase
      .from("stock_alerts")
      .select("product_id, level, min_stock, created_at")
      .eq("shop_id", shopId)
      .is("resolved_at", null)
      .order("created_at")
      .order("id");
    if (error) throw error;
    return (data as AlertRow[]).map((row) => ({
      productId: row.product_id,
      level: Number(row.level),
      minStock: Number(row.min_stock),
      createdAt: new Date(row.created_at),
    }));
  }
}
