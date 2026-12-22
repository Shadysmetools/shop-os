import { describe, expect, it } from "vitest";

import { costingStrategies, WeightedAverageCosting } from "./costing";

// T-PUR-3 (PRD 05, PUR-6): what a product costs after a delivery. Money in
// piastres (whole numbers), quantities with up to 3 decimals. No floats.

const weighted = new WeightedAverageCosting();
const cost = (onHand: number, oldCost: number, qtyIn: number, costIn: number) =>
  weighted.newCost({ onHand, oldCost, qtyIn, costIn });

describe("WeightedAverageCosting", () => {
  it("the ticket: 10 at 50 EGP + 10 at 60 EGP = 55 EGP", () => {
    expect(cost(10, 5000, 10, 6000)).toBe(5500);
  });

  it("the PRD: 10 at 20 + 10 at 30 = 25", () => {
    expect(cost(10, 2000, 10, 3000)).toBe(2500);
  });

  it("nothing (or less than nothing) on hand: the new price", () => {
    expect(cost(0, 5000, 10, 6000)).toBe(6000);
    expect(cost(-3, 5000, 10, 6000)).toBe(6000);
  });

  it("weights by quantity: 30 at 10.00 + 10 at 20.00 = 12.50", () => {
    expect(cost(30, 1000, 10, 2000)).toBe(1250);
  });

  it("decimal quantities (kg) are exact", () => {
    // (2.5 × 40.00 + 0.5 × 100.00) / 3 = 50.00
    expect(cost(2.5, 4000, 0.5, 10000)).toBe(5000);
    // (0.001 × 1 + 0.002 × 2) / 0.003 = 1.666… → 2 piastres
    expect(cost(0.001, 1, 0.002, 2)).toBe(2);
  });

  it("rounds to the nearest piastre, half up", () => {
    // (1 × 100 + 1 × 101) / 2 = 100.5 → 101
    expect(cost(1, 100, 1, 101)).toBe(101);
    // (2 × 100 + 1 × 101) / 3 = 100.33 → 100
    expect(cost(2, 100, 1, 101)).toBe(100);
  });

  it("free goods pull the cost down; a 0 cost stays 0", () => {
    expect(cost(10, 1000, 10, 0)).toBe(500);
    expect(cost(0, 1000, 5, 0)).toBe(0);
  });

  it("large numbers stay exact (no float drift)", () => {
    // 999,999,999 pieces at 1,000,000.00 EGP + 1 at 0 = 99,999,999.9 piastres
    expect(cost(999_999_999, 100_000_000, 1, 0)).toBe(100_000_000);
    expect(cost(123_456.789, 987_654_321, 0.001, 1)).toBe(987_654_313);
  });

  it("refuses what can't arrive: 0 or negative quantity, negative cost", () => {
    expect(() => cost(1, 1, 0, 1)).toThrow();
    expect(() => cost(1, 1, -1, 1)).toThrow();
    expect(() => cost(1, 1, 1, -1)).toThrow();
  });
});

describe("costingStrategies", () => {
  it("knows the shop's method by its name", () => {
    expect(costingStrategies.weighted_average).toBeInstanceOf(
      WeightedAverageCosting,
    );
  });
});
