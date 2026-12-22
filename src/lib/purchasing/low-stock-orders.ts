import type { Unit } from "@/lib/products/product-repository";

import type { SupplierChoice } from "./supplier-choices";

// T-PUR-1 (PRD 05): "Create PO" on the low-stock list fills a draft purchase
// order with one supplier's low products: (min stock × 2) − on hand, at the
// last cost.

/** A low product, with who sells it to us and what it cost last. */
export type LowItem = {
  productId: string;
  name: string;
  unit: Unit;
  onHand: number;
  minStock: number;
  supplier: SupplierChoice | null; // its default supplier
  cost: number | null; // piastres
};

export type LowStockLine = {
  productId: string;
  name: string;
  unit: Unit;
  qty: number;
  cost: number | null;
};

export type LowStockOrder = {
  supplier: SupplierChoice | null; // null: products with no default supplier
  lines: LowStockLine[];
};

/** How many to order: back up to twice the min stock. Whole pieces and
 * boxes (rounded up), 3 decimals for kg and liters, like the stock. */
export function reorderQty(minStock: number, onHand: number, unit: Unit) {
  const missing = minStock * 2 - onHand;
  if (unit === "piece" || unit === "box") return Math.ceil(missing - 1e-9);
  return Math.ceil(missing * 1000 - 1e-6) / 1000;
}

/** One order per supplier, by name; products with no supplier last. */
export function lowStockOrders(items: LowItem[]): LowStockOrder[] {
  const orders = new Map<string, LowStockOrder>();
  for (const item of items) {
    const key = item.supplier?.id ?? "";
    if (!orders.has(key))
      orders.set(key, { supplier: item.supplier, lines: [] });
    orders.get(key)!.lines.push({
      productId: item.productId,
      name: item.name,
      unit: item.unit,
      qty: reorderQty(item.minStock, item.onHand, item.unit),
      cost: item.cost,
    });
  }
  return [...orders.values()].sort((a, b) =>
    !a.supplier
      ? 1
      : !b.supplier
        ? -1
        : a.supplier.name.localeCompare(b.supplier.name),
  );
}
