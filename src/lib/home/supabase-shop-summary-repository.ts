import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  ShopSummary,
  ShopSummaryRepository,
} from "./shop-summary-repository";

// The real one: calls shop_home_summary (one row; security definer since
// T-REP-5: it checks membership itself, once, so another shop's id gives
// zeros; stock_value is NULL unless the user is an owner or manager).
// The stock value (on hand x cost) lives ONLY in that SQL function, so when
// cost prices move to their own table (#109) that function is the one thing
// to change.
export class SupabaseShopSummaryRepository implements ShopSummaryRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async summary(shopId: string): Promise<ShopSummary> {
    const { data, error } = await this.supabase
      .rpc("shop_home_summary", { p_shop_id: shopId })
      .single<{
        product_count: number;
        low_stock_count: number;
        stock_value: number | string | null;
      }>();
    if (error) throw error;
    return {
      productCount: data.product_count,
      lowStockCount: data.low_stock_count,
      stockValue: data.stock_value === null ? null : Number(data.stock_value),
    };
  }
}
