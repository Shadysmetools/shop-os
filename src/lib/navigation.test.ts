import { describe, expect, it } from "vitest";

import { moreLinks, tabs, tabIsActive } from "./navigation";

// T-UX-3: the phone tab bar and the More page, per role.

describe("tabs", () => {
  it("owner and manager: Home, Products, Stock, More", () => {
    for (const role of ["owner", "manager"] as const)
      expect(tabs(role).map((t) => t.label)).toEqual([
        "home",
        "products",
        "stock",
        "more",
      ]);
  });

  it("cashier: no Stock (the low-stock page is for managing)", () => {
    expect(tabs("cashier").map((t) => t.label)).toEqual([
      "home",
      "products",
      "more",
    ]);
  });

  it("Stock opens the Low stock page", () => {
    expect(tabs("owner").find((t) => t.label === "stock")?.href).toBe(
      "/app/low-stock",
    );
  });
});

describe("moreLinks", () => {
  it("owner: Quick sale, Sales, Reports, Approvals, Purchases, Contacts, Staff and Settings", () => {
    expect(moreLinks("owner").map((l) => l.label)).toEqual([
      "quickSale",
      "sales",
      "reports",
      "approvals",
      "purchases",
      "contacts",
      "staff",
      "settings",
    ]);
  });
  it("manager: Quick sale, Sales, Reports, Purchases and Contacts", () => {
    expect(moreLinks("manager").map((l) => l.label)).toEqual([
      "quickSale",
      "sales",
      "reports",
      "purchases",
      "contacts",
    ]);
  });
  it("cashier: Reports (their own, T-REP-4), no Purchases (cost prices, T-INV-8)", () => {
    expect(moreLinks("cashier").map((l) => l.label)).toEqual([
      "quickSale",
      "sales",
      "reports",
      "contacts",
    ]);
  });
});

describe("tabIsActive", () => {
  it.each([
    ["/app", "/app", true],
    ["/app/products", "/app", false],
    ["/app/products/abc/edit", "/app/products", true],
    ["/app/low-stock", "/app/low-stock", true],
    ["/app/more", "/app/more", true],
    // Pages opened from More light up More.
    ["/app/staff", "/app/more", true],
    ["/app/settings", "/app/more", true],
    ["/app/contacts/abc/edit", "/app/more", true],
    ["/app/sales/new", "/app/more", true],
    ["/app/approvals", "/app/more", true],
    ["/app/products", "/app/more", false],
  ])("%s lights up %s: %s", (pathname, href, expected) => {
    expect(tabIsActive(pathname, href)).toBe(expected);
  });
});
