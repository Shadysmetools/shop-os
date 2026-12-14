// Who may do what: the ONE place for role rules in the app (PRD 01, Roles).
// The UI uses it to hide menu items, and server code uses it to refuse.
// The database enforces the same rules with RLS (private.has_role), because
// hiding a button is not security.
//
// When the PRD table changes, change this map AND docs/prd/01 together:
// src/lib/permissions.test.ts compares them row by row.

export const roles = ["owner", "manager", "cashier"] as const;
export type Role = (typeof roles)[number];

const rules = {
  // Shop settings, billing
  "settings.manage": ["owner"],
  // Invite and remove staff, change roles
  "staff.manage": ["owner"],
  // Products, purchasing (cashier: view only)
  "products.manage": ["owner", "manager"],
  "products.view": ["owner", "manager", "cashier"],
  // Cost prices and profit
  "costPrices.view": ["owner", "manager"],
  // Sell
  "sales.create": ["owner", "manager", "cashier"],
  // See all sales (a cashier sees only their own, D4)
  "sales.viewAll": ["owner", "manager"],
  // Cancel an invoice: its stock comes back (the database: cancel_sale)
  "sales.cancelInvoice": ["owner", "manager"],
  // See, add and edit customers and suppliers (PRD 03)
  "contacts.manage": ["owner", "manager", "cashier"],
  // Set a contact's credit limit (the database: trigger contacts_guard_fields)
  "contacts.creditLimit": ["owner", "manager"],
  // Set or fix a contact's opening balance (the database:
  // set_contact_opening_balance)
  "contacts.openingBalance": ["owner", "manager"],
  // Delete a note someone else wrote (the database: policy
  // contact_notes_delete_own_or_manager). Everyone deletes their own.
  "contacts.deleteAnyNote": ["owner", "manager"],
  // Approve a discount over 20% (D1)
  "discounts.approveOver20": ["owner"],
} as const satisfies Record<string, readonly Role[]>;

export type Action = keyof typeof rules;
export const actions = Object.keys(rules) as Action[];

/** True if this role may do this action. Unknown or missing role: false. */
export function can(role: Role | null | undefined, action: Action): boolean {
  if (!role) return false;
  return (rules[action] as readonly Role[]).includes(role);
}
