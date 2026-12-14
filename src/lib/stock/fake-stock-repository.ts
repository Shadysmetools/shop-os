import type { Unit } from "@/lib/products/product-repository";

import {
  adjustmentReasons,
  type StockChange,
  type StockLevel,
  type StockMovement,
  type StockRepository,
  type StockResult,
} from "./stock-repository";

// T-INV-3: an in-memory StockRepository for unit tests. Same rules as the
// database function adjust_stock: your shop only, a valid quantity, opening
// once, a reason for adjustments, whole numbers for piece/box, a note of at
// most 200 characters, never below zero.
//
// Quantities are kept as whole THOUSANDTHS (2.5 kg = 2500), like the
// database's numeric(12, 3). Adding JavaScript decimals directly would
// drift: 0.3 - 0.1 - 0.2 is not exactly 0 there.

type Row = Omit<StockMovement, "qty"> & {
  productId: string;
  milli: number; // qty in thousandths
  seq: number; // insert order, for "newest first"
};

const toMilli = (qty: number) => Math.round(qty * 1000);
const trimmed = (note: string | null) => note?.trim() || null;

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
      note: trimmed(change.note),
      milli: toMilli(change.qty),
      createdAt: new Date().toISOString(),
      userName: null,
      userEmail: "owner@example.com",
      userDeleted: false,
      seq: this.seq++,
    });
  }

  private mine(productId: string) {
    return this.products.get(productId)?.shopId === this.shopId;
  }

  private onHandMilli(productId: string) {
    return this.rows
      .filter((r) => r.productId === productId)
      .reduce((sum, r) => sum + r.milli, 0);
  }

  async onHand(productId: string) {
    return this.mine(productId) ? this.onHandMilli(productId) / 1000 : 0;
  }

  /** No orders here, so nothing is reserved: see FakeSalesRepository. */
  async levels(shopId: string, productIds: string[]) {
    const result = new Map<string, StockLevel>();
    for (const id of productIds)
      if (this.products.get(id)?.shopId === shopId) {
        const onHand = this.onHandMilli(id) / 1000;
        result.set(id, { onHand, reserved: 0, available: onHand });
      }
    return result;
  }

  async history(productId: string, limit = 50): Promise<StockMovement[]> {
    if (!this.mine(productId)) return [];
    const max = Math.min(Math.max(limit, 1), 200); // like the database
    return this.rows
      .filter((r) => r.productId === productId)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, max)
      .map((r) => ({
        id: r.id,
        type: r.type,
        reason: r.reason,
        note: r.note,
        qty: r.milli / 1000,
        createdAt: r.createdAt,
        userName: r.userName,
        userEmail: r.userEmail,
        userDeleted: r.userDeleted,
      }));
  }

  async change(productId: string, change: StockChange): Promise<StockResult> {
    const { qty } = change;
    // Same order of checks as adjust_stock.
    // More than 3 decimals? (1.005 * 1000 is 1004.9999... in JavaScript,
    // so compare with a tiny tolerance, not ===.)
    if (
      !Number.isFinite(qty) ||
      qty === 0 ||
      Math.abs(qty * 1000 - toMilli(qty)) > 1e-6
    )
      return { ok: false, error: "invalidQty" };
    const product = this.products.get(productId);
    if (!product || !this.mine(productId))
      return { ok: false, error: "notFound" };
    if (
      change.type === "adjustment" &&
      !adjustmentReasons.includes(change.reason)
    )
      return { ok: false, error: "reasonRequired" };
    if ((trimmed(change.note)?.length ?? 0) > 200)
      return { ok: false, error: "noteTooLong" };
    const after = this.onHandMilli(productId) + toMilli(qty);
    if ((product.unit === "piece" || product.unit === "box") && after % 1000)
      return { ok: false, error: "wholeUnitsOnly" };
    if (
      change.type === "opening" &&
      this.rows.some((r) => r.productId === productId)
    )
      return { ok: false, error: "openingExists" };
    if (after < 0) return { ok: false, error: "belowZero" };
    this.addMovement(productId, change);
    return { ok: true };
  }
}
