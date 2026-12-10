import { can, type Role } from "@/lib/permissions";

import type { ShopSummary } from "./shop-summary-repository";

// What the home screen shows (T-UX-2), decided in one pure function so the
// rules are unit-tested: a brand-new shop gets one step, the low-stock card
// links only for roles that may open that page, and the stock value (money
// at cost) is only for roles that see cost prices, even if the data
// layer returned it by mistake.
export type HomeCards =
  | { kind: "empty" }
  | {
      kind: "cards";
      lowStock: { count: number; href: string | null };
      productCount: number;
      stockValue: number | null;
    };

export function homeCards(summary: ShopSummary, role: Role): HomeCards {
  if (summary.productCount === 0) return { kind: "empty" };
  return {
    kind: "cards",
    lowStock: {
      count: summary.lowStockCount,
      href: can(role, "products.manage") ? "/app/low-stock" : null,
    },
    productCount: summary.productCount,
    stockValue: can(role, "costPrices.view") ? summary.stockValue : null,
  };
}
