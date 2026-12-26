import type { ContactType } from "../contact-repository";

// T-CON-4: who owes whom (PRD 03). The stock ledger's idea, for money: a
// balance is never a number someone edits, it is the sum of lines.
//
// THE SIGN RULE (the same in the migration create_contact_ledger):
//   plus  = they owe the shop more (an invoice on credit)
//   minus = the shop owes them more (a payment they make, a supplier's bill)
// So a balance above 0 means they owe us, below 0 that we owe them.
//
// The app talks to the ledger ONLY through this interface (ADR 0004):
//   - supabase-contact-ledger-repository.ts: the real one (RLS applies)
//   - fake-contact-ledger-repository.ts: in memory, for unit tests
// Both must pass contact-ledger-repository.contract.ts.

/** People only add "opening" by hand. The others come from sales and
 * purchases. */
export const ledgerEntryTypes = [
  "opening", // what was owed before Shop OS
  "invoice",
  "payment", // money from them
  "bill",
  "supplier_payment", // money to them
  "return",
] as const;
export type LedgerEntryType = (typeof ledgerEntryTypes)[number];

export type LedgerEntry = {
  id: string;
  type: LedgerEntryType;
  amount: number; // piastres, with the sign above
  createdAt: string;
  // What caused it (SAL and PUR): which invoice, payment, bill or return.
  ref: { type: string; id: string } | null;
  // Who made it: a cashier gets the first name only and never an email
  // (the same rule as the stock history, T-UX-3).
  userName: string | null;
  userEmail: string | null;
  userDeleted: boolean;
};

export type ContactBalance = {
  balance: number; // piastres; 0 = nothing owed
  opening: number | null; // the part set as opening balance; null = never set
};

/** Someone who owes us, or a supplier we owe, as the lists show them. */
export type Debtor = {
  id: string;
  name: string;
  phone: string;
  type: ContactType;
  balance: number; // piastres: above 0 = they owe us, below 0 = we owe them
};
export type OwingSearch = {
  query?: string; // part of a name or phone, as typed; empty = everyone
  page: number; // from 1
  pageSize: number;
};

/** Expected problems, returned (not thrown) so callers must handle them. */
export type LedgerError =
  | "notFound" // no such contact in this shop
  | "invalidAmount" // not whole piastres, or more than maxOpening
  | "openingChanged"; // someone else changed it since you looked
export type LedgerResult = { ok: true } | { ok: false; error: LedgerError };

/** 10 billion EGP. Same limit as the database. */
export const maxOpening = 1_000_000_000_000;

export const isLedgerAmount = (amount: number) =>
  Number.isInteger(amount) && Math.abs(amount) <= maxOpening;

export interface ContactLedgerRepository {
  balance(shopId: string, contactId: string): Promise<ContactBalance>;
  /** Balances for a page of contacts, in one query. None = not in the map. */
  balances(shopId: string, contactIds: string[]): Promise<Map<string, number>>;
  /** "Who owes me": active contacts with a balance above 0, the biggest
   * first, one page at a time; and how many there are. */
  owing(
    shopId: string,
    search: OwingSearch,
  ): Promise<{ items: Debtor[]; total: number }>;
  /** "Suppliers I owe" (T-PUR-4): active suppliers with a balance below 0,
   * the biggest debt first, in the same way. */
  owed(
    shopId: string,
    search: OwingSearch,
  ): Promise<{ items: Debtor[]; total: number }>;
  /** The contact's lines, newest first (at most `limit`). */
  statement(
    shopId: string,
    contactId: string,
    limit?: number,
  ): Promise<LedgerEntry[]>;
  /**
   * Say what was owed before Shop OS. Again later = fix it: a new line with
   * the difference. `seen` is the opening balance you were looking at
   * (null = never set): if someone changed it meanwhile, nothing is saved.
   * Only owners and managers (contacts.openingBalance).
   */
  setOpening(
    shopId: string,
    contactId: string,
    amount: number,
    seen: number | null,
  ): Promise<LedgerResult>;
}
