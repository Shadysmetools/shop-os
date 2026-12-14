import type {
  Contact,
  ContactChanges,
  ContactInput,
  ContactRepository,
  ContactResult,
  ContactSearch,
} from "./contact-repository";
import { contactSearchTerm, contactSearchText } from "./contact-search";
import { normalizePhone } from "./normalize-phone";

// T-CON-1: an in-memory ContactRepository for unit tests. Same rules as the
// database (contact-repository.contract.ts checks it): phone in +20 format
// and unique per shop, archive instead of delete, one shop never sees
// another's contacts, newest first.
//
// It acts as an owner (no roles, so never "notAllowed") and does NOT check
// the other fields (blank name, negative limit...): the form's check and
// the real database do.

// Copies, so a caller changing a returned contact can't change the store.
const copy = (contact: Contact): Contact => structuredClone(contact);

export class FakeContactRepository implements ContactRepository {
  // Newest first, like the database's list order.
  private contacts: Contact[] = [];

  async list(shopId: string, options: { includeArchived?: boolean } = {}) {
    return this.contacts
      .filter(
        (c) => c.shopId === shopId && (options.includeArchived || c.isActive),
      )
      .map(copy);
  }

  async search(
    shopId: string,
    { type, query = "", page, pageSize }: ContactSearch,
  ) {
    const term = contactSearchTerm(query);
    const matches = (await this.list(shopId)).filter(
      (c) =>
        (type === null || c.type === type || c.type === "both") &&
        contactSearchText(c.name, c.phone).includes(term),
    );
    const start = (page - 1) * pageSize;
    return {
      items: matches.slice(start, start + pageSize),
      total: matches.length,
    };
  }

  async get(shopId: string, id: string) {
    const contact = this.find(shopId, id);
    return contact ? copy(contact) : null;
  }

  async create(shopId: string, input: ContactInput): Promise<ContactResult> {
    const phone = normalizePhone(input.phone);
    if (!phone) return { ok: false, error: "phoneInvalid" };
    if (this.phoneTaken(shopId, phone))
      return { ok: false, error: "phoneTaken" };

    const contact: Contact = {
      ...input,
      phone,
      id: crypto.randomUUID(),
      shopId,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.contacts.unshift(contact);
    return { ok: true, contact: copy(contact) };
  }

  async update(
    shopId: string,
    id: string,
    changes: ContactChanges,
  ): Promise<ContactResult> {
    // Fields left out (undefined) keep their old value, like the database.
    const given: ContactChanges = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    );
    if (given.phone !== undefined) {
      const phone = normalizePhone(given.phone);
      if (!phone) return { ok: false, error: "phoneInvalid" };
      given.phone = phone;
    }
    const contact = this.find(shopId, id);
    if (!contact) return { ok: false, error: "notFound" };
    if (given.phone && this.phoneTaken(shopId, given.phone, id))
      return { ok: false, error: "phoneTaken" };
    Object.assign(contact, given);
    return { ok: true, contact: copy(contact) };
  }

  async archive(shopId: string, id: string) {
    return this.setActive(shopId, id, false);
  }

  async restore(shopId: string, id: string) {
    return this.setActive(shopId, id, true);
  }

  private async setActive(
    shopId: string,
    id: string,
    isActive: boolean,
  ): Promise<ContactResult> {
    const contact = this.find(shopId, id);
    if (!contact) return { ok: false, error: "notFound" };
    contact.isActive = isActive;
    return { ok: true, contact: copy(contact) };
  }

  private find(shopId: string, id: string) {
    return this.contacts.find((c) => c.shopId === shopId && c.id === id);
  }

  private phoneTaken(shopId: string, phone: string, ownId?: string) {
    return this.contacts.some(
      (c) => c.shopId === shopId && c.phone === phone && c.id !== ownId,
    );
  }
}
