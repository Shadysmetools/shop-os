import type { SupabaseClient } from "@supabase/supabase-js";

import type { Unit } from "@/lib/products/product-repository";
import { productName } from "@/lib/sales/product-name";
import type { OpenAlert } from "@/lib/stock/stock-alert-repository";
import { SupabaseStockAlertRepository } from "@/lib/stock/supabase-stock-alert-repository";

import type { LowItem } from "./low-stock-orders";

type Row = {
  id: string;
  supplier: { id: string; name: string; is_active: boolean } | null;
  product_costs: { cost_price: number }[] | { cost_price: number } | null;
};

/**
 * T-PUR-1: the shop's low products (the open alerts, T-INV-4) with their
 * default supplier and last cost. For owners and managers: the cost is
 * theirs only (RLS), like the list itself.
 */
export async function loadLowStock(
  supabase: SupabaseClient,
  shopId: string,
  locale: "ar" | "en",
): Promise<{ alerts: OpenAlert[]; items: LowItem[] }> {
  const alerts = await new SupabaseStockAlertRepository(supabase).listOpen(
    shopId,
  );
  if (alerts.length === 0) return { alerts, items: [] };
  const { data, error } = await supabase
    .from("products")
    .select(
      "id, supplier:contacts!products_shop_id_default_supplier_id_fkey(id, name, is_active), product_costs(cost_price)",
    )
    .eq("shop_id", shopId)
    .in(
      "id",
      alerts.map((a) => a.productId),
    );
  if (error) throw error;
  const rows = new Map((data as unknown as Row[]).map((r) => [r.id, r]));
  const items = alerts.map((a): LowItem => {
    const row = rows.get(a.productId);
    const cost = Array.isArray(row?.product_costs)
      ? row.product_costs[0]
      : row?.product_costs;
    return {
      productId: a.productId,
      name: productName(a, locale),
      unit: a.unit as Unit,
      onHand: a.onHand,
      minStock: a.minStock,
      // Archived since it was picked: no order can go to it any more.
      supplier: row?.supplier?.is_active
        ? { id: row.supplier.id, name: row.supplier.name }
        : null,
      cost: cost ? Number(cost.cost_price) : null,
    };
  });
  return { alerts, items };
}
