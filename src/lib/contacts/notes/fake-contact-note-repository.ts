import type {
  AddNoteResult,
  ContactNote,
  ContactNoteRepository,
  RemoveNoteResult,
} from "./contact-note-repository";

// T-CON-5: an in-memory ContactNoteRepository for unit tests. Acts as an
// owner who wrote every note (no roles).
export class FakeContactNoteRepository implements ContactNoteRepository {
  // contact id -> its shop and its notes, newest first.
  private contacts = new Map<
    string,
    { shopId: string; notes: ContactNote[] }
  >();

  newContact(shopId: string): string {
    const id = crypto.randomUUID();
    this.contacts.set(id, { shopId, notes: [] });
    return id;
  }

  async list(shopId: string, contactId: string, limit: number) {
    const contact = this.contacts.get(contactId);
    const notes = contact?.shopId === shopId ? contact.notes : [];
    return {
      notes: structuredClone(notes.slice(0, limit)),
      more: notes.length > limit,
    };
  }

  async add(
    shopId: string,
    contactId: string,
    body: string,
  ): Promise<AddNoteResult> {
    const contact = this.contacts.get(contactId);
    if (contact?.shopId !== shopId) return { ok: false, error: "notFound" };
    contact.notes.unshift({
      id: crypto.randomUUID(),
      body,
      createdAt: new Date().toISOString(),
      mine: true,
      userName: "Owner",
      userEmail: "owner@example.com",
      userDeleted: false,
    });
    return { ok: true };
  }

  async remove(shopId: string, noteId: string): Promise<RemoveNoteResult> {
    for (const contact of this.contacts.values()) {
      const at = contact.notes.findIndex((note) => note.id === noteId);
      if (contact.shopId !== shopId || at === -1) continue;
      contact.notes.splice(at, 1);
      return { ok: true };
    }
    return { ok: false, error: "noteNotDeleted" };
  }
}
