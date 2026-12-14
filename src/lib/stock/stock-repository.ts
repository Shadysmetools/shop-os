// T-INV-3: the stock ledger (PRD 02, INV-4 to INV-6; CLAUDE.md rule 5).
//
// Stock is never a number someone edits. Every change is one row in
// stock_movements ("this product changed by +20, opening stock"), like a
// line on a bank statement. On hand = the sum of all rows. A wrong row is
// never changed or deleted: you add a new, opposite row.
//
// The app talks to the ledger ONLY through this interface (ADR 0004):
//   - supabase-stock-repository.ts: the real one (RLS applies)
//   - fake-stock-repository.ts: in memory, for unit tests
// Both must pass stock-repository.contract.ts.

/** Why stock changed. Sales, purchases and returns come in later tickets. */
export const movementTypes = [
  "opening", // the first count when a product is added
  "sale",
  "purchase",
  "adjustment", // a manual fix, always with a reason
  "returned",
] as const;
export type MovementType = (typeof movementTypes)[number];

/** Why a manual adjustment was made (PRD 02, INV-5). */
export const adjustmentReasons = ["count", "damaged", "lost"] as const;
export type AdjustmentReason = (typeof adjustmentReasons)[number];

export type StockMovement = {
  id: string;
  type: MovementType;
  reason: AdjustmentReason | null; // only for adjustments
  note: string | null;
  qty: number; // signed: +20 in, -3 out. Decimals for kg and liter.
  createdAt: string;
  // Who made it (T-UX-3). The name is copied onto the line when it is
  // written, so it survives the account. A cashier gets the first name only
  // and never an email; owners and managers get the full name and the email
  // (the name is the user's own and can be faked, the email can't).
  userName: string | null;
  userEmail: string | null; // null for a cashier, or once deleted
  userDeleted: boolean; // the account is gone (userName is the copy)
};

/** What the owner or manager fills in. */
export type StockChange =
  | { type: "opening"; qty: number; note: string | null }
  | {
      type: "adjustment";
      qty: number;
      reason: AdjustmentReason;
      note: string | null;
    };

/** Expected problems, returned (not thrown) so callers must handle them. */
export type StockError =
  | "notFound" // no such product in your shop
  | "invalidQty" // 0, not a number, or more than 3 decimals
  | "noteTooLong" // more than 200 characters
  | "belowZero" // on hand would go under 0
  | "openingExists" // opening stock only while there are no movements yet
  | "wholeUnitsOnly" // 2.5 of a "piece" product
  | "reasonRequired"; // an adjustment without a reason

export type StockResult = { ok: true } | { ok: false; error: StockError };

/** T-SAL-2. Reserved = held for confirmed orders. Available = on hand -
 * reserved: what can still be sold. Below 0 when held stock was lost. */
export type StockLevel = {
  onHand: number;
  reserved: number;
  available: number;
};

export interface StockRepository {
  /** On hand: the sum of the product's movements (0 if none, or not yours). */
  onHand(productId: string): Promise<number>;
  /** The levels of many products of this shop in one query (0 if none). */
  levels(
    shopId: string,
    productIds: string[],
  ): Promise<Map<string, StockLevel>>;
  /** The product's movements, newest first (at most `limit`). */
  history(productId: string, limit?: number): Promise<StockMovement[]>;
  /** Add one movement. Only owners and managers (products.manage). */
  change(productId: string, change: StockChange): Promise<StockResult>;
}
