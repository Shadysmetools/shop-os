import type { Unit } from "@/lib/products/product-repository";

import {
  adjustmentReasons,
  type StockChange,
  type StockMovement,
  type StockRepository,
  type StockResult,
} from "./stock-repository";

// T-INV-3: an in-memory StockRepository for unit tests. Same rules as the
// database function adjust_stock: your shop only, opening once, a reason for
// adjustments, whole numbers for piece/box, never below zero.

type Row = StockMovement & { productId: string; seq: number };

export class FakeStockRepository implements StockRepository {
  private products = new Map<string, { shopId: string; unit: Unit }>();
  private rows: Row[] = [];
  private seq = 0;

  /** @param shopId the shop the pretend user is an owner of */
  constructor(private readonly shopId: string) {}

  /** Test setup: a product of any shop. */
  addProduct(id: string, shopId: string, unit: Unit) {
    this.products.set(id, { shopId, unit });
  }

  /** Test setup: a movement with no checks (like the seed). */
  addMovement(productId: string, change: StockChange) {
    this.rows.push({
      id: crypto.randomUUID(),
      productId,
      type: change.type,
      reason: change.type === "adjustment" ? change.reason : null,
      note: change.note,
      qty: change.qty,
      createdAt: new Date().toISOString(),
      userName: "Test owner",
      seq: this.seq++,
    });
  }

  private mine(productId: string) {
    return this.products.get(productId)?.shopId === this.shopId;
  }

  async onHand(productId: string) {
    if (!this.mine(productId)) return 0;
    return this.rows
      .filter((r) => r.productId === productId)
      .reduce((sum, r) => sum + r.qty, 0);
  }

  async history(productId: string, limit = 50): Promise<StockMovement[]> {
    if (!this.mine(productId)) return [];
    return this.rows
      .filter((r) => r.productId === productId)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        type: r.type,
        reason: r.reason,
        note: r.note,
        qty: r.qty,
        createdAt: r.createdAt,
        userName: r.userName,
      }));
  }

  async change(productId: string, change: StockChange): Promise<StockResult> {
    const product = this.products.get(productId);
    if (!product || !this.mine(productId))
      return { ok: false, error: "notFound" };
    if (
      change.type === "adjustment" &&
      !adjustmentReasons.includes(change.reason)
    )
      return { ok: false, error: "reasonRequired" };
    if (
      (product.unit === "piece" || product.unit === "box") &&
      !Number.isInteger(change.qty)
    )
      return { ok: false, error: "wholeUnitsOnly" };
    if (
      change.type === "opening" &&
      this.rows.some((r) => r.productId === productId)
    )
      return { ok: false, error: "openingExists" };
    if ((await this.onHand(productId)) + change.qty < 0)
      return { ok: false, error: "belowZero" };
    this.addMovement(productId, change);
    return { ok: true };
  }
}
