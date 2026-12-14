// T-CON-5: short notes on a contact ("Pays on Thursdays", PRD 03 CON-5).
// Everyone in the shop reads and adds; you delete your own, an owner or
// manager deletes any. Nobody edits one.
//
// The app talks to notes ONLY through this interface (ADR 0004):
//   - supabase-contact-note-repository.ts: the real one (RLS applies)
//   - fake-contact-note-repository.ts: in memory, for unit tests
// Both must pass contact-note-repository.contract.ts.

export type ContactNote = {
  id: string;
  body: string;
  createdAt: string;
  mine: boolean; // the person looking wrote it
  // Who wrote it: a cashier gets the first name only and never an email
  // (the same rule as the statement, T-CON-4).
  userName: string | null;
  userEmail: string | null;
  userDeleted: boolean;
};

/** Expected problems, returned (not thrown) so callers must handle them. */
export type AddNoteResult = { ok: true } | { ok: false; error: "notFound" };
// Not mine, already deleted, or another shop's: all look the same.
export type RemoveNoteResult =
  { ok: true } | { ok: false; error: "noteNotDeleted" };

export interface ContactNoteRepository {
  /** The newest `limit` notes, newest first; `more` = there are older ones. */
  list(
    shopId: string,
    contactId: string,
    limit: number,
  ): Promise<{ notes: ContactNote[]; more: boolean }>;
  add(shopId: string, contactId: string, body: string): Promise<AddNoteResult>;
  remove(shopId: string, noteId: string): Promise<RemoveNoteResult>;
}
