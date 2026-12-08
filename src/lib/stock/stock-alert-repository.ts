// T-INV-4: low-stock alerts. A product is LOW when on hand <= its min stock
// and min stock > 0 (0 = not watched). While low it has ONE open alert.
// The database function sync_stock_alert is the real rule; the fake copies
// it for unit tests. Both pass stock-alert-repository.contract.ts.

/** What sync did: opened an alert, closed one, or nothing. */
export type AlertSync = "opened" | "resolved" | "unchanged" | "notFound";

/** One row of the low-stock list (T-INV-4 part 2). */
export type OpenAlert = {
  productId: string;
  nameAr: string | null;
  nameEn: string | null;
  unit: string;
  onHand: number; // today's stock, not the stock when the alert opened
  minStock: number; // the product's min stock today
  since: Date; // when it became low
};

export interface StockAlertRepository {
  /** Make this product's alert match its stock now. Safe to call twice. */
  sync(productId: string): Promise<AlertSync>;
  /** The shop's open alerts, oldest first. */
  listOpen(shopId: string): Promise<OpenAlert[]>;
  /** How many products are low now (the menu badge). */
  countOpen(shopId: string): Promise<number>;
}
