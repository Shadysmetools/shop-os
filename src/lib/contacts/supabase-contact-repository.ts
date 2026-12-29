import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { containsPattern } from "@/lib/products/normalize-search";

import type {
  Contact,
  ContactChanges,
  ContactError,
  ContactInput,
  ContactPage,
  ContactRepository,
  ContactResult,
  ContactSearch,
  ContactType,
} from "./contact-repository";
import { contactSearchTerm } from "./contact-search";
import { normalizePhone } from "./normalize-phone";

// T-CON-1: the real ContactRepository, and the ONLY code that queries the
// contacts table. Give it a client logged in as the user (the publishable
// key + their cookies, src/lib/supabase/server.ts), so RLS decides what
// they may see and change. Every query also filters by shop_id itself.
//
// Someone outside the shop: create throws the database's permission error
// (42501), or "notAllowed" when a credit limit is given (the trigger runs
// first); update, archive and restore return "notFound", because RLS hides
// the row.

type Row = {
  id: string;
  shop_id: string;
  type: ContactType;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  tax_id: string | null;
  credit_limit: number | null;
  is_active: boolean;
  created_at: string;
};

const columns =
  "id, shop_id, type, name, phone, email, address, tax_id, credit_limit, is_active, created_at";

const toContact = (row: Row): Contact => ({
  id: row.id,
  shopId: row.shop_id,
  type: row.type,
  name: row.name,
  phone: row.phone,
  email: row.email,
  address: row.address,
  taxId: row.tax_id,
  creditLimit: row.credit_limit,
  isActive: row.is_active,
  createdAt: row.created_at,
});

// Our fields -> contacts columns. A field left out stays undefined, which
// JSON drops, so the database keeps its old value.
const toRow = (fields: ContactChanges & { isActive?: boolean }) => ({
  type: fields.type,
  name: fields.name,
  phone: fields.phone,
  email: fields.email,
  address: fields.address,
  tax_id: fields.taxId,
  credit_limit: fields.creditLimit,
  is_active: fields.isActive,
});

// Database errors we expect -> our own error. Anything else is a bug or an
// outage: throw it.
function toError(error: PostgrestError): ContactError {
  if (
    error.code === "23505" &&
    error.message.includes("contacts_shop_id_phone_key")
  )
    return "phoneTaken";
  if (error.message === "contact_manager_only") return "notAllowed";
  if (error.message === "contact_has_bills") return "hasBills";
  throw error;
}

// A contact id is a UUID. Anything else can't be a contact, and the
// database would answer with an error (22P02) instead of "no row".
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SupabaseContactRepository implements ContactRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(shopId: string, options: { includeArchived?: boolean } = {}) {
    let query = this.supabase
      .from("contacts")
      .select(columns)
      .eq("shop_id", shopId)
      .order("created_at", { ascending: false });
    if (!options.includeArchived) query = query.eq("is_active", true);

    const { data, error } = await query;
    if (error) throw error;
    return (data as Row[]).map(toContact);
  }

  async search(shopId: string, search: ContactSearch): Promise<ContactPage> {
    const from = (search.page - 1) * search.pageSize;
    const { data, error, count } = await this.matching(shopId, search, false)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + search.pageSize - 1);

    // Past the last page: PostgREST answers PGRST103 and no count. Ask for
    // the count alone, so "Page 9 of 2" can say 2.
    if (error?.code === "PGRST103") {
      const counted = await this.matching(shopId, search, true);
      if (counted.error) throw counted.error;
      return { items: [], total: counted.count ?? 0 };
    }
    if (error) throw error;
    return {
      items: (data as unknown as Row[]).map(toContact),
      total: count ?? 0,
    };
  }

  // The search's filters, shared by the page query and the count query.
  private matching(shopId: string, search: ContactSearch, head: boolean) {
    const term = contactSearchTerm(search.query ?? "");
    const fields = head ? "id" : (columns as string);
    const counted = { count: "exact", head } as const;
    const query = term
      ? // A database function, so the search can use its index under RLS.
        this.supabase
          .rpc(
            "search_contacts",
            { p_shop_id: shopId, p_pattern: containsPattern(term) },
            counted,
          )
          .select(fields)
      : this.supabase
          .from("contacts")
          .select(fields, counted)
          .eq("shop_id", shopId)
          .eq("is_active", true);
    return search.type ? query.in("type", [search.type, "both"]) : query;
  }

  async get(shopId: string, id: string) {
    if (!uuid.test(id)) return null;
    const { data, error } = await this.supabase
      .from("contacts")
      .select(columns)
      .eq("shop_id", shopId)
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? toContact(data as Row) : null;
  }

  async create(shopId: string, input: ContactInput): Promise<ContactResult> {
    const phone = normalizePhone(input.phone);
    if (!phone) return { ok: false, error: "phoneInvalid" };
    const { data, error } = await this.supabase
      .from("contacts")
      .insert({ shop_id: shopId, ...toRow({ ...input, phone }) })
      .select(columns)
      .single();
    if (error) return { ok: false, error: toError(error) };
    return { ok: true, contact: toContact(data as Row) };
  }

  async update(
    shopId: string,
    id: string,
    changes: ContactChanges,
  ): Promise<ContactResult> {
    if (changes.phone === undefined) return this.change(shopId, id, changes);
    const phone = normalizePhone(changes.phone);
    if (!phone) return { ok: false, error: "phoneInvalid" };
    return this.change(shopId, id, { ...changes, phone });
  }

  archive(shopId: string, id: string) {
    return this.change(shopId, id, { isActive: false });
  }

  restore(shopId: string, id: string) {
    return this.change(shopId, id, { isActive: true });
  }

  private async change(
    shopId: string,
    id: string,
    fields: ContactChanges & { isActive?: boolean },
  ): Promise<ContactResult> {
    if (!uuid.test(id)) return { ok: false, error: "notFound" };
    // Nothing to change: PostgREST would answer "no row" to an empty update.
    if (Object.values(fields).every((value) => value === undefined)) {
      const contact = await this.get(shopId, id);
      return contact ? { ok: true, contact } : { ok: false, error: "notFound" };
    }
    const { data, error } = await this.supabase
      .from("contacts")
      .update(toRow(fields))
      .eq("shop_id", shopId)
      .eq("id", id)
      .select(columns)
      .maybeSingle();
    if (error) return { ok: false, error: toError(error) };
    // No row: it doesn't exist in this shop, or RLS hid it from this user.
    if (!data) return { ok: false, error: "notFound" };
    return { ok: true, contact: toContact(data as Row) };
  }
}
