import { describe, expect, it } from "vitest";

import { homeCards } from "./home-cards";

const summary = { productCount: 12, lowStockCount: 3, stockValue: 250000 };

describe("homeCards", () => {
  it("a shop with no products gets the one empty step", () => {
    expect(
      homeCards({ productCount: 0, lowStockCount: 0, stockValue: 0 }, "owner"),
    ).toEqual({ kind: "empty" });
  });

  it("owner and manager see the stock value and a link to Low stock", () => {
    for (const role of ["owner", "manager"] as const)
      expect(homeCards(summary, role)).toEqual({
        kind: "cards",
        lowStock: { count: 3, href: "/app/low-stock" },
        productCount: 12,
        stockValue: 250000,
      });
  });

  it("a cashier sees the counts but no money and no link, even if the data had the value", () => {
    expect(homeCards(summary, "cashier")).toEqual({
      kind: "cards",
      lowStock: { count: 3, href: null },
      productCount: 12,
      stockValue: null,
    });
  });
});
