import { describe, expect, it } from "vitest";

import { addOne, cartReducer, emptyCart, lineProblem, type Cart } from "./cart";

// T-SAL-3: the cart of the quick sale.
const product = (productId: string, available: number, more = {}) => ({
  productId,
  name: productId,
  unit: "piece" as const,
  unitPrice: 100,
  available,
  ...more,
});
const add = (cart: Cart, ...args: Parameters<typeof product>) =>
  cartReducer(cart, { type: "add", product: product(...args) });
const quantities = (cart: Cart) => cart.lines.map((l) => [l.productId, l.qty]);

describe("adding a product", () => {
  it("a new one is a new line; the same one again is one more", () => {
    const kg = { unit: "kg" };
    let cart = add(add(add(emptyCart, "tea", 9), "rice", 9, kg), "tea", 9);
    expect(quantities(cart)).toEqual([
      ["tea", "2"],
      ["rice", "1"],
    ]);
    // Arabic digits, and half a kilo, are counted on too.
    cart = cartReducer(cart, { type: "qty", productId: "tea", qty: "٣" });
    cart = cartReducer(cart, { type: "qty", productId: "rice", qty: "0.3" });
    cart = add(add(cart, "tea", 9), "rice", 9, kg);
    expect(quantities(cart)).toEqual([
      ["tea", "4"],
      ["rice", "1.3"],
    ]);
  });

  it("never more than there is: the quantity stays, and it says so", () => {
    let cart = add(add(emptyCart, "case", 1), "case", 1);
    expect(quantities(cart)).toEqual([["case", "1"]]);
    expect(cart.short).toEqual([
      { productId: "case", name: "case", available: 1 },
    ]);
    // Scanning something else doesn't hide it; the same one again says it once.
    cart = add(add(cart, "tea", 9), "case", 1);
    expect(cart.short).toHaveLength(1);
    expect(cartReducer(cart, { type: "seen" }).short).toEqual([]);
    // New stock arrived meanwhile: now it fits.
    cart = add(cart, "case", 5);
    expect(quantities(cart)[0]).toEqual(["case", "2"]);
    expect(cart.short).toEqual([]);
  });

  it("none left isn't added; 0 is the least it says", () => {
    const cart = add(emptyCart, "case", -2);
    expect(cart.lines).toEqual([]);
    expect(cart.short[0].available).toBe(0);
  });

  it("less than one kilo left: what is there", () => {
    const cart = add(emptyCart, "rice", 0.4, { unit: "kg" });
    expect(quantities(cart)).toEqual([["rice", "0.4"]]);
    expect(cart.short).toEqual([]);
  });

  it("scanned again after a price change: the new price", () => {
    const cart = add(add(emptyCart, "tea", 9), "tea", 9, { unitPrice: 120 });
    expect(cart.lines).toMatchObject([{ qty: "2", unitPrice: 120 }]);
  });

  it("without a limit (a quotation), any number", () => {
    const line = { productId: "a", unit: "piece" as const };
    const none: (typeof line & { qty: string })[] = [];
    const once = addOne(none, line).lines;
    expect(addOne(once, line).lines).toEqual([{ ...line, qty: "2" }]);
  });
});

it("the server's answer: new prices, or how many there are", () => {
  let cart = add(add(emptyCart, "tea", 9), "rice", 9);
  cart = cartReducer(cart, {
    type: "prices",
    prices: [{ productId: "tea", unitPrice: 150 }],
  });
  expect(cart.lines.map((l) => l.unitPrice)).toEqual([150, 100]);
  cart = cartReducer(cart, {
    type: "available",
    productId: "rice",
    available: 0,
  });
  expect(cart.lines.map(lineProblem)).toEqual([null, "notEnoughStock"]);
  cart = cartReducer(cart, { type: "remove", productId: "rice" });
  expect(quantities(cart)).toEqual([["tea", "1"]]);
});

it("what is wrong with a typed quantity", () => {
  const problem = (qty: string) => lineProblem({ ...product("tea", 5), qty });
  expect(problem("5")).toBeNull();
  expect(problem("6")).toBe("notEnoughStock");
  expect(problem("1.5")).toBe("wholeUnits");
  expect(problem("")).toBe("qtyInvalid");
});

describe("a discount on a line (T-SAL-5)", () => {
  const discounted = (discount: string) =>
    cartReducer(add(emptyCart, "tea", 9), {
      type: "discount",
      productId: "tea",
      discount,
    });

  it("stays when the product is scanned again", () => {
    const [line] = add(discounted("10"), "tea", 9).lines;
    expect(line).toMatchObject({ qty: "2", discount: "10" });
  });

  it("is checked like the quantity", () => {
    expect(lineProblem(discounted("٢٥").lines[0])).toBeNull();
    expect(lineProblem(discounted("").lines[0])).toBeNull();
    expect(lineProblem(discounted("101").lines[0])).toBe("invalidDiscount");
  });
});
