// T-INV-4: low-stock alerts. A product is LOW when on hand <= its min stock
// and min stock > 0 (0 = not watched). While low it has ONE open alert.
// The database function sync_stock_alert is the real rule; the fake copies
// it for unit tests. Both pass stock-alert-repository.contract.ts.

/** What sync did: opened an alert, closed one, or nothing. */
export type AlertSync = "opened" | "resolved" | "unchanged" | "notFound";

export type OpenAlert = {
  productId: string;
  level: number; // on hand when the alert opened
  minStock: number; // the minimum at that time
  createdAt: Date;
};

export interface StockAlertRepository {
  /** Make this product's alert match its stock now. Safe to call twice. */
  sync(productId: string): Promise<AlertSync>;
  /** The shop's open alerts, oldest first. */
  listOpen(shopId: string): Promise<OpenAlert[]>;
}
