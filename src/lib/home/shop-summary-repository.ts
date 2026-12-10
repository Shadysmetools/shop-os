// T-UX-2 (#111): the numbers on the home screen, from SQL in ONE query.
// Only the Supabase implementation touches the database (ADR 0004).

export type ShopSummary = {
  productCount: number; // active products
  lowStockCount: number; // active, min stock > 0, on hand <= min stock
  /** Stock on hand x cost price in piastres. null: this role may not see it. */
  stockValue: number | null;
};

export interface ShopSummaryRepository {
  summary(shopId: string): Promise<ShopSummary>;
}
