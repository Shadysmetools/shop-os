import { describe, expect, it } from "vitest";

import { actions, can, roles, type Action, type Role } from "./permissions";

// The PRD 01 role table, written out by hand. If someone changes the map in
// permissions.ts without changing the PRD (or the other way round), a row
// here fails and names the role and action.
const expected: Record<Action, Record<Role, boolean>> = {
  "settings.manage": { owner: true, manager: false, cashier: false },
  "staff.manage": { owner: true, manager: false, cashier: false },
  "products.manage": { owner: true, manager: true, cashier: false },
  "products.view": { owner: true, manager: true, cashier: true },
  "costPrices.view": { owner: true, manager: true, cashier: false },
  "sales.create": { owner: true, manager: true, cashier: true },
  "sales.viewAll": { owner: true, manager: true, cashier: false },
  "sales.cancelInvoice": { owner: true, manager: true, cashier: false },
  "contacts.manage": { owner: true, manager: true, cashier: true },
  "contacts.creditLimit": { owner: true, manager: true, cashier: false },
  "contacts.openingBalance": { owner: true, manager: true, cashier: false },
  "contacts.deleteAnyNote": { owner: true, manager: true, cashier: false },
  "discounts.approveOver20": { owner: true, manager: false, cashier: false },
};

describe("can(role, action) matches the PRD 01 role table", () => {
  it("covers exactly the roles and actions of the table", () => {
    expect([...roles]).toEqual(["owner", "manager", "cashier"]);
    expect([...actions].sort()).toEqual(Object.keys(expected).sort());
  });

  for (const action of actions) {
    for (const role of roles) {
      const allowed = expected[action][role];
      it(`${role} ${allowed ? "can" : "cannot"} ${action}`, () => {
        expect(can(role, action)).toBe(allowed);
      });
    }
  }

  it("says no for an unknown role (fail closed)", () => {
    expect(can("guest" as Role, "products.view")).toBe(false);
    expect(can(undefined, "products.view")).toBe(false);
  });
});
