// T-CON-1: the ContactRepository (Repository pattern, ADR 0004), same shape
// as ProductRepository. The rest of the app talks to contacts ONLY through
// this interface. Two implementations:
//   - supabase-contact-repository.ts: the real one (RLS applies)
//   - fake-contact-repository.ts: in memory, for unit tests
// Both must pass the same tests (contact-repository.contract.ts).

export const contactTypes = ["customer", "supplier", "both"] as const;
export type ContactType = (typeof contactTypes)[number];

/** What you fill in to add a contact. Only the phone is cleaned up here. */
export type ContactInput = {
  type: ContactType;
  name: string;
  phone: string; // as typed (010..., +20 10...): saved in +20 format
  email: string | null;
  address: string | null;
  taxId: string | null;
  creditLimit: number | null; // piastres; null = no limit set, 0 = no credit
};

export type Contact = ContactInput & {
  id: string;
  shopId: string;
  isActive: boolean; // false = archived
  createdAt: string;
};

/** What you can change later: any part of the input. */
export type ContactChanges = Partial<ContactInput>;

/** Expected problems, returned (not thrown) so callers must handle them. */
export type ContactError =
  | "phoneInvalid" // not a phone number
  | "phoneTaken" // a contact of this shop has this phone (maybe archived)
  | "notAllowed" // a cashier may not set a credit limit, archive or restore
  | "hasBills" // we buy from them or owe them: they stay a supplier (T-PUR-4)
  | "notFound"; // no such contact in this shop

export type ContactResult =
  { ok: true; contact: Contact } | { ok: false; error: ContactError };

/** What the contacts list asks for (T-CON-2). Pages start at 1. */
export type ContactSearch = {
  // A contact that is both shows under customers AND suppliers; null = all.
  type: "customer" | "supplier" | null;
  query?: string; // part of a name or phone, as typed; empty = everyone
  page: number;
  pageSize: number;
};

/** One page of results, and how many match in total. */
export type ContactPage = { items: Contact[]; total: number };

export interface ContactRepository {
  /**
   * Contacts of the shop, newest first. Archived ones only if asked.
   * The database answers at most 1,000 rows: a screen uses search().
   */
  list(
    shopId: string,
    options?: { includeArchived?: boolean },
  ): Promise<Contact[]>;
  /** Active contacts of one tab (T-CON-3: that match the query), newest
   * first, one page at a time. */
  search(shopId: string, search: ContactSearch): Promise<ContactPage>;
  /** One contact of the shop (archived too), or null. */
  get(shopId: string, id: string): Promise<Contact | null>;
  create(shopId: string, input: ContactInput): Promise<ContactResult>;
  update(
    shopId: string,
    id: string,
    changes: ContactChanges,
  ): Promise<ContactResult>;
  /** Hide from lists; never deleted (invoices and balances point to it). */
  archive(shopId: string, id: string): Promise<ContactResult>;
  /**
   * Bring an archived contact back. Its phone stayed taken all along, so
   * adding the person again answers "phoneTaken".
   */
  restore(shopId: string, id: string): Promise<ContactResult>;
}
