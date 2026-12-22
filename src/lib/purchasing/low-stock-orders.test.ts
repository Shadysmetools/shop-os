import { describe, expect, it } from "vitest";

import { lowStockOrders, reorderQty, type LowItem } from "./low-stock-orders";

// T-PUR-1 (PRD 05): "Create PO" on the low-stock list. One draft per
// supplier, with its low products: (min stock × 2) − on hand, at the last
// cost.

const item = (over: Partial<LowItem>): LowItem => ({
  productId: crypto.randomUUID(),
  name: "Cable",
  unit: "piece",
  available: 1,
  minStock: 5,
  supplier: { id: "s-nile", name: "Nile" },
  cost: 2500,
  ...over,
});

describe("reorderQty", () => {
  it("is twice the min stock less what is available", () => {
    expect(reorderQty(5, 1, "piece")).toBe(9);
    expect(reorderQty(5, 5, "box")).toBe(5);
    expect(reorderQty(5, 0, "piece")).toBe(10);
  });

  it("covers stock below zero too", () => {
    expect(reorderQty(5, -2, "piece")).toBe(12);
  });

  it("whole pieces and boxes, rounded up; kg and liters to 3 decimals", () => {
    expect(reorderQty(2.5, 1.2, "piece")).toBe(4); // 3.8
    expect(reorderQty(2.5, 1.2, "kg")).toBe(3.8);
    expect(reorderQty(1.0005, 0, "liter")).toBe(2.001);
  });
});

describe("lowStockOrders", () => {
  it("one order per supplier, by name; products with none come last", () => {
    const orders = lowStockOrders([
      item({ name: "Cream" }),
      item({ name: "Soap", supplier: null }),
      item({ name: "Case", supplier: { id: "s-delta", name: "Delta" } }),
      item({ name: "Oil" }),
    ]);
    expect(
      orders.map((o) => [o.supplier?.name ?? null, o.lines.map((l) => l.name)]),
    ).toEqual([
      ["Delta", ["Case"]],
      ["Nile", ["Cream", "Oil"]],
      [null, ["Soap"]],
    ]);
  });

  it("each line: how many to order and the last cost", () => {
    const [order] = lowStockOrders([
      item({ productId: "p1", available: 2, minStock: 4, cost: 1250 }),
    ]);
    expect(order.lines).toEqual([
      { productId: "p1", name: "Cable", unit: "piece", qty: 6, cost: 1250 },
    ]);
  });

  it("nothing low: no orders", () => {
    expect(lowStockOrders([])).toEqual([]);
  });
});
