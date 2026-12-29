import type { ContactType } from "../contact-repository";
import { contactSearchTerm, contactSearchText } from "../contact-search";

import {
  isLedgerAmount,
  type ContactLedgerRepository,
  type LedgerEntry,
  type LedgerEntryType,
  type LedgerResult,
  type OwingSearch,
} from "./contact-ledger-repository";

// T-CON-4: an in-memory ContactLedgerRepository for unit tests. Acts as an
// owner (no roles). Tests add contacts and the entries of later tickets with
// newContact() and addEntry().
export class FakeContactLedgerRepository implements ContactLedgerRepository {
  // contact id -> its shop and its lines, newest first.
  private contacts = new Map<
    string,
    {
      shopId: string;
      name: string;
      type: ContactType;
      entries: LedgerEntry[];
    }
  >();

  newContact(
    shopId: string,
    name = "Contact",
    type: ContactType = "customer",
  ): string {
    const id = crypto.randomUUID();
    this.contacts.set(id, { shopId, name, type, entries: [] });
    return id;
  }

  addEntry(
    shopId: string,
    contactId: string,
    type: LedgerEntryType,
    amount: number,
  ) {
    this.entriesOf(shopId, contactId)?.unshift({
      id: crypto.randomUUID(),
      type,
      amount,
      createdAt: new Date().toISOString(),
      ref: null,
      userName: "Owner",
      userEmail: "owner@example.com",
      userDeleted: false,
    });
  }

  async balance(shopId: string, contactId: string) {
    const entries = this.entriesOf(shopId, contactId) ?? [];
    const openings = entries.filter((e) => e.type === "opening");
    return {
      balance: sum(entries),
      opening: openings.length ? sum(openings) : null,
    };
  }

  async balances(shopId: string, contactIds: string[]) {
    return new Map(
      contactIds.flatMap((id) => {
        const entries = this.entriesOf(shopId, id);
        return entries?.length ? [[id, sum(entries)] as const] : [];
      }),
    );
  }

  async owing(shopId: string, search: OwingSearch) {
    return this.debts(shopId, search, (c) => c.balance > 0);
  }

  async owed(shopId: string, search: OwingSearch) {
    return this.debts(
      shopId,
      search,
      (c) => c.balance < 0 && c.type !== "customer",
    );
  }

  private debts(
    shopId: string,
    { query = "", page, pageSize }: OwingSearch,
    wanted: (c: { balance: number; type: ContactType }) => boolean,
  ) {
    const phone = "+201000000000";
    const term = contactSearchTerm(query);
    const debtors = [...this.contacts]
      .filter(([, c]) => c.shopId === shopId)
      .map(([id, c]) => ({
        id,
        name: c.name,
        phone,
        type: c.type,
        balance: sum(c.entries),
      }))
      .filter(
        (c) => wanted(c) && contactSearchText(c.name, phone).includes(term),
      )
      .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
    const start = (page - 1) * pageSize;
    return {
      items: debtors.slice(start, start + pageSize),
      total: debtors.length,
    };
  }

  async statement(shopId: string, contactId: string, limit = 50) {
    return structuredClone(
      (this.entriesOf(shopId, contactId) ?? []).slice(0, limit),
    );
  }

  async setOpening(
    shopId: string,
    contactId: string,
    amount: number,
    seen: number | null,
  ): Promise<LedgerResult> {
    if (!isLedgerAmount(amount)) return { ok: false, error: "invalidAmount" };
    if (!this.entriesOf(shopId, contactId))
      return { ok: false, error: "notFound" };
    const { opening } = await this.balance(shopId, contactId);
    const difference = amount - (opening ?? 0);
    if (difference === 0) return { ok: true };
    if (opening !== seen) return { ok: false, error: "openingChanged" };
    this.addEntry(shopId, contactId, "opening", difference);
    return { ok: true };
  }

  private entriesOf(shopId: string, contactId: string) {
    const contact = this.contacts.get(contactId);
    return contact?.shopId === shopId ? contact.entries : undefined;
  }
}

const sum = (entries: LedgerEntry[]) =>
  entries.reduce((total, entry) => total + entry.amount, 0);
