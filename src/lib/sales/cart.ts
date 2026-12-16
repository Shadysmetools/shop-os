import type { Unit } from "@/lib/products/product-repository";

import { readDiscount, readQty } from "./quotation-form";

// T-SAL-3: the cart of the quick sale, as plain functions. It lives in the
// browser until Pay. The database checks the prices and the stock again; here
// is only what the cashier sees while scanning.

type Line = { productId: string; unit: Unit; qty: string }; // qty: as typed

/**
 * A product was picked or scanned: a new line, or one more of it. Never more
 * than `max`: then nothing changes and tooFew is true. The rest of the line
 * (its price) is always the newest. Also used by the quotation form.
 */
export function addOne<L extends Line>(
  lines: L[],
  product: Omit<L, "qty">,
  max = Infinity,
): { lines: L[]; tooFew: boolean } {
  const there = lines.find((line) => line.productId === product.productId);
  if (!there) {
    if (max <= 0) return { lines, tooFew: true };
    // 0.4 kg left: all of it.
    const line = { ...product, qty: String(Math.min(1, max)) } as L;
    return { lines: [...lines, line], tooFew: false };
  }
  const now = readQty(there.qty, there.unit);
  const qty = now.ok ? Number((now.qty + 1).toFixed(3)) : 1;
  const tooFew = qty > max;
  const line = {
    ...there,
    ...product,
    qty: tooFew ? there.qty : String(qty),
  };
  return { lines: lines.map((l) => (l === there ? line : l)), tooFew };
}

export type CartLine = Line & {
  name: string;
  unitPrice: number; // piastres
  available: number; // when it was last scanned
  discount?: string; // in %, as typed (T-SAL-5)
};
export type Cart = {
  lines: CartLine[];
  // "Only 1 available": stays until the cashier saw it, because the next scan
  // may already be on its way.
  short: { productId: string; name: string; available: number }[];
};
export const emptyCart: Cart = { lines: [], short: [] };

export type CartChange =
  | { type: "add"; product: Omit<CartLine, "qty"> }
  | { type: "qty"; productId: string; qty: string }
  | { type: "discount"; productId: string; discount: string }
  | { type: "remove"; productId: string }
  | { type: "seen" }
  // What the server answered.
  | { type: "prices"; prices: { productId: string; unitPrice: number }[] }
  | { type: "available"; productId: string; available: number };

export function cartReducer(cart: Cart, change: CartChange): Cart {
  const edit = (productId: string, changes: Partial<CartLine>) => ({
    ...cart,
    lines: cart.lines.map((line) =>
      line.productId === productId ? { ...line, ...changes } : line,
    ),
  });
  switch (change.type) {
    case "add": {
      const { productId, name, available } = change.product;
      const { lines, tooFew } = addOne(cart.lines, change.product, available);
      const short = cart.short.filter((s) => s.productId !== productId);
      if (tooFew)
        short.push({ productId, name, available: Math.max(available, 0) });
      return { lines, short };
    }
    case "qty":
      return edit(change.productId, { qty: change.qty });
    case "discount":
      return edit(change.productId, { discount: change.discount });
    case "available":
      return edit(change.productId, { available: change.available });
    case "remove":
      return {
        lines: cart.lines.filter((l) => l.productId !== change.productId),
        short: cart.short.filter((s) => s.productId !== change.productId),
      };
    case "seen":
      return { ...cart, short: [] };
    case "prices":
      return {
        ...cart,
        lines: cart.lines.map((line) => ({
          ...line,
          unitPrice:
            change.prices.find((p) => p.productId === line.productId)
              ?.unitPrice ?? line.unitPrice,
        })),
      };
  }
}

/** What is wrong with this line: a key under Sales.errors. */
export function lineProblem(line: CartLine): string | null {
  const read = readQty(line.qty, line.unit);
  if (!read.ok) return read.error;
  if (read.qty > line.available) return "notEnoughStock";
  const discount = readDiscount(line.discount ?? "");
  return discount.ok ? null : discount.error;
}
