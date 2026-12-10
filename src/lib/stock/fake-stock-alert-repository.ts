import type {
  AlertSync,
  OpenAlert,
  StockAlertRepository,
} from "./stock-alert-repository";

// In-memory StockAlertRepository for unit tests. It acts as a member of ONE
// shop, like the database does with row-level security (T-INV-4).
type Product = {
  shopId: string;
  nameEn: string;
  minStock: number;
  onHand: number;
  archived?: boolean;
};
type Alert = { shopId: string; productId: string; since: Date };

export class FakeStockAlertRepository implements StockAlertRepository {
  private products = new Map<string, Product>();
  private alerts: Alert[] = [];
  private tick = 0;

  constructor(private readonly myShopId: string) {}

  addProduct(
    id: string,
    shopId: string,
    minStock: number,
    onHand = 0,
    nameEn = "Product",
  ) {
    this.products.set(id, { shopId, nameEn, minStock, onHand });
  }

  move(id: string, qty: number) {
    this.product(id).onHand += qty;
  }

  setMinStock(id: string, minStock: number) {
    this.product(id).minStock = minStock;
  }

  archive(id: string) {
    this.product(id).archived = true;
  }

  async sync(productId: string): Promise<AlertSync> {
    const p = this.products.get(productId);
    if (!p || p.shopId !== this.myShopId) return "notFound";
    const open = this.alerts.find((a) => a.productId === productId);
    const low = this.isLow(p);
    if (low && !open) {
      this.alerts.push({
        shopId: p.shopId,
        productId,
        // Strictly increasing, so "oldest first" is well defined.
        since: new Date(Date.UTC(2026, 0, 1) + ++this.tick),
      });
      return "opened";
    }
    if (!low && open) {
      this.alerts = this.alerts.filter((a) => a !== open);
      return "resolved";
    }
    return "unchanged";
  }

  async listOpen(shopId: string): Promise<OpenAlert[]> {
    if (shopId !== this.myShopId) return [];
    // Like the database: only products that are low NOW, even if an alert
    // was never closed.
    return this.alerts
      .filter(
        (a) => a.shopId === shopId && this.isLow(this.product(a.productId)),
      )
      .map(({ productId, since }) => {
        const p = this.product(productId);
        return {
          productId,
          nameAr: null,
          nameEn: p.nameEn,
          unit: "piece",
          onHand: p.onHand,
          minStock: p.minStock,
          since,
        };
      });
  }

  async countOpen(shopId: string): Promise<number> {
    return (await this.listOpen(shopId)).length;
  }

  private isLow(p: Product): boolean {
    return !p.archived && p.minStock > 0 && p.onHand <= p.minStock;
  }

  private product(id: string): Product {
    const p = this.products.get(id);
    if (!p) throw new Error(`no product ${id}`);
    return p;
  }
}
