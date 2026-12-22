// T-PUR-3 (PRD 05, PUR-6): what a product costs after goods arrive. A
// Strategy (doc 12): each costing method is one class with newCost(), so
// another one (last price, FIFO) can be added without touching receiving.
//
// The database does the same sum inside receive_purchase_order
// (private.new_product_cost), in the same transaction as the stock; a
// database test checks both give the same answers.
//
// Money is whole piastres. Quantities have up to 3 decimals, so they are
// counted in thousandths, and the sum is done with BigInt: no float ever
// touches money (CLAUDE.md rule 4).

export type CostInput = {
  onHand: number; // before this delivery; can be below 0 (treated as 0)
  oldCost: number; // piastres
  qtyIn: number; // what arrived, > 0
  costIn: number; // piastres each, what the supplier charged
};

export interface CostingStrategy {
  /** The new cost each, in piastres. */
  newCost(input: CostInput): number;
}

const thousandths = (qty: number) => BigInt(Math.round(qty * 1000));

/**
 * (on hand × old cost + qty in × cost in) / (on hand + qty in), to the
 * nearest piastre (half up). Nothing on hand (or less): the new price.
 * Example: 10 at 50.00 + 10 at 60.00 = (500 + 600) / 20 = 55.00.
 */
export class WeightedAverageCosting implements CostingStrategy {
  newCost({ onHand, oldCost, qtyIn, costIn }: CostInput): number {
    if (!(qtyIn > 0) || !(costIn >= 0) || !Number.isInteger(costIn))
      throw new RangeError("Nothing arrived, or a cost that can't be");
    if (onHand <= 0) return costIn;
    const have = thousandths(onHand);
    const come = thousandths(qtyIn);
    const total = have * BigInt(oldCost) + come * BigInt(costIn);
    const qty = have + come;
    const two = BigInt(2);
    // Half up: floor((2 × total + qty) / (2 × qty)). Everything is >= 0.
    return Number((two * total + qty) / (two * qty));
  }
}

/** The methods a shop can use, by the name kept in the database. */
export const costingStrategies = {
  weighted_average: new WeightedAverageCosting(),
} satisfies Record<string, CostingStrategy>;

export type CostingMethod = keyof typeof costingStrategies;
