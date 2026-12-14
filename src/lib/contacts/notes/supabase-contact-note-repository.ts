import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  AddNoteResult,
  ContactNoteRepository,
  RemoveNoteResult,
} from "./contact-note-repository";

// T-CON-5: the real ContactNoteRepository, the only code that touches
// contact_notes. Give it a client logged in as the user, so RLS applies.

type NoteRow = {
  id: string;
  body: string;
  created_at: string;
  mine: boolean;
  user_name: string | null;
  user_email: string | null;
  user_deleted: boolean;
};

export class SupabaseContactNoteRepository implements ContactNoteRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(shopId: string, contactId: string, limit: number) {
    const { data, error } = await this.supabase.rpc("contact_notes_list", {
      p_shop_id: shopId,
      p_contact_id: contactId,
      p_limit: limit + 1, // one more, to know if there are older ones
    });
    if (error) throw error;
    const rows = data as NoteRow[];
    return {
      notes: rows.slice(0, limit).map((row) => ({
        id: row.id,
        body: row.body,
        createdAt: row.created_at,
        mine: row.mine,
        userName: row.user_name,
        userEmail: row.user_email,
        userDeleted: row.user_deleted,
      })),
      more: rows.length > limit,
    };
  }

  async add(
    shopId: string,
    contactId: string,
    body: string,
  ): Promise<AddNoteResult> {
    // The database fills in who and when.
    const { error } = await this.supabase
      .from("contact_notes")
      .insert({ shop_id: shopId, contact_id: contactId, body });
    if (!error) return { ok: true };
    // Foreign key: no such contact in this shop.
    if (error.code === "23503") return { ok: false, error: "notFound" };
    throw error;
  }

  async remove(shopId: string, noteId: string): Promise<RemoveNoteResult> {
    // RLS skips a note I may not delete, so ask what was really deleted.
    const { data, error } = await this.supabase
      .from("contact_notes")
      .delete()
      .eq("shop_id", shopId)
      .eq("id", noteId)
      .select("id");
    if (error) throw error;
    return data.length ? { ok: true } : { ok: false, error: "noteNotDeleted" };
  }
}
