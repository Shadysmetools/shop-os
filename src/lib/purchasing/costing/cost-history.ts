import type { SupabaseClient } from "@supabase/supabase-js";

// T-PUR-3: each change of a product's cost, with what caused it: a delivery
// of a purchase order, or a change by hand (the product form). Owners and
// managers only (costs, T-INV-8); for anybody else the list is empty (RLS).

export type CostChange = {
  at: string;
  oldCost: number; // piastres
  newCost: number;
  byName: string | null;
  order: { id: string; number: string } | null; // null = by hand
};

type Row = {
  created_at: string;
  old_cost: number;
  new_cost: number;
  created_by_name: string | null;
  receipt: { order: { id: string; number: string } } | null;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SupabaseCostHistory {
  constructor(private readonly supabase: SupabaseClient) {}

  /** Newest first, the last 50. */
  async list(shopId: string, productId: string): Promise<CostChange[]> {
    if (!uuid.test(productId)) return [];
    const { data, error } = await this.supabase
      .from("product_cost_changes")
      .select(
        "created_at, old_cost, new_cost, created_by_name, receipt:goods_receipts(order:purchase_orders(id, number))",
      )
      .eq("shop_id", shopId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data as unknown as Row[]).map((row) => ({
      at: row.created_at,
      oldCost: Number(row.old_cost),
      newCost: Number(row.new_cost),
      byName: row.created_by_name,
      order: row.receipt?.order ?? null,
    }));
  }
}
