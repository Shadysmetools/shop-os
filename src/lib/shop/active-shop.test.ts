import { describe, expect, it } from "vitest";

import { formIsForAnotherShop, pickMembership } from "./active-shop";

// T-ACC-15: which of my shops is open. The cookie only CHOOSES among the
// shops I belong to right now; it never adds one.
const shopA = { role: "owner" as const, shop: { id: "shop-a" } };
const shopB = { role: "cashier" as const, shop: { id: "shop-b" } };

describe("pickMembership", () => {
  it("no shops: nothing", () => {
    expect(pickMembership([], "shop-a")).toBeNull();
  });

  it("one shop: that one, whatever the cookie says", () => {
    expect(pickMembership([shopA], undefined)).toBe(shopA);
    expect(pickMembership([shopA], "shop-x")).toBe(shopA);
  });

  it("two shops: the one in the cookie", () => {
    expect(pickMembership([shopA, shopB], "shop-b")).toBe(shopB);
    expect(pickMembership([shopA, shopB], "shop-a")).toBe(shopA);
  });

  it("two shops, no choice yet: nothing (they must pick)", () => {
    expect(pickMembership([shopA, shopB], undefined)).toBeNull();
  });

  it("two shops, the cookie names a shop I'm not in (removed, or edited): nothing", () => {
    expect(pickMembership([shopA, shopB], "shop-x")).toBeNull();
  });
});

// A form remembers the shop its page was opened for. After switching shop
// in another tab, saving it must not land in the newly opened shop.
describe("formIsForAnotherShop", () => {
  const formFor = (shopId?: string) => {
    const data = new FormData();
    if (shopId) data.set("shopId", shopId);
    return data;
  };

  it("same shop: fine", () => {
    expect(formIsForAnotherShop(formFor("shop-a"), "shop-a")).toBe(false);
  });

  it("the page was for another shop: stale", () => {
    expect(formIsForAnotherShop(formFor("shop-a"), "shop-b")).toBe(true);
  });

  it("a form that doesn't say: fine (the open shop applies)", () => {
    expect(formIsForAnotherShop(formFor(), "shop-b")).toBe(false);
  });
});
