import type { SupabaseClient } from "@supabase/supabase-js";

import { containsPattern } from "@/lib/products/normalize-search";

import { contactSearchTerm } from "../contact-search";
import {
  isLedgerAmount,
  type ContactBalance,
  type ContactLedgerRepository,
  type Debtor,
  type LedgerEntry,
  type LedgerEntryType,
  type LedgerResult,
  type OwingSearch,
} from "./contact-ledger-repository";

// T-CON-4: the real ContactLedgerRepository, the only code that touches the
// contact ledger. It never writes to the table: the database functions in
// the create_contact_ledger migration check the rules and insert. Give it a
// client logged in as the user, so RLS applies.

type StatementRow = {
  id: string;
  entry_type: LedgerEntryType;
  amount: number;
  created_at: string;
  ref_type: string | null;
  ref_id: string | null;
  user_name: string | null;
  user_email: string | null;
  user_deleted: boolean;
};

export class SupabaseContactLedgerRepository implements ContactLedgerRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async balance(shopId: string, contactId: string): Promise<ContactBalance> {
    const { data, error } = await this.supabase
      .from("contact_balances")
      .select("balance, opening")
      .eq("shop_id", shopId)
      .eq("contact_id", contactId)
      .maybeSingle();
    if (error) throw error;
    // No lines yet: no row.
    return data ?? { balance: 0, opening: null };
  }

  async balances(shopId: string, contactIds: string[]) {
    if (contactIds.length === 0) return new Map<string, number>();
    const { data, error } = await this.supabase
      .from("contact_balances")
      .select("contact_id, balance")
      .eq("shop_id", shopId)
      .in("contact_id", contactIds);
    if (error) throw error;
    return new Map(
      (data as { contact_id: string; balance: number }[]).map((row) => [
        row.contact_id,
        row.balance,
      ]),
    );
  }

  owing(shopId: string, search: OwingSearch) {
    return this.debts("contacts_owing", shopId, search);
  }

  owed(shopId: string, search: OwingSearch) {
    return this.debts("suppliers_owed", shopId, search);
  }

  /** The biggest debt first: the highest balance of who owes us, the lowest
   * (the most below 0) of who we owe. */
  private async debts(
    list: "contacts_owing" | "suppliers_owed",
    shopId: string,
    { query = "", page, pageSize }: OwingSearch,
  ) {
    const matching = (head: boolean) =>
      this.supabase.rpc(
        list,
        {
          p_shop_id: shopId,
          p_pattern: containsPattern(contactSearchTerm(query)),
        },
        { count: "exact", head },
      );
    const from = (page - 1) * pageSize;
    const { data, error, count } = await matching(false)
      .order("balance", { ascending: list === "suppliers_owed" })
      .order("id") // the same balance: a fixed order, so pages don't overlap
      .range(from, from + pageSize - 1);
    // Past the last page: PostgREST answers PGRST103 and no count.
    if (error?.code === "PGRST103") {
      const counted = await matching(true);
      if (counted.error) throw counted.error;
      return { items: [], total: counted.count ?? 0 };
    }
    if (error) throw error;
    return { items: data as Debtor[], total: count ?? 0 };
  }

  async statement(
    shopId: string,
    contactId: string,
    limit = 50,
  ): Promise<LedgerEntry[]> {
    const { data, error } = await this.supabase.rpc("contact_statement", {
      p_shop_id: shopId,
      p_contact_id: contactId,
      p_limit: limit,
    });
    if (error) throw error;
    return (data as StatementRow[]).map((row) => ({
      id: row.id,
      type: row.entry_type,
      amount: row.amount,
      createdAt: row.created_at,
      ref:
        row.ref_type && row.ref_id
          ? { type: row.ref_type, id: row.ref_id }
          : null,
      userName: row.user_name,
      userEmail: row.user_email,
      userDeleted: row.user_deleted,
    }));
  }

  async setOpening(
    shopId: string,
    contactId: string,
    amount: number,
    seen: number | null,
  ): Promise<LedgerResult> {
    if (!isLedgerAmount(amount)) return { ok: false, error: "invalidAmount" };
    const { error } = await this.supabase.rpc("set_contact_opening_balance", {
      p_shop_id: shopId,
      p_contact_id: contactId,
      p_amount: amount,
      p_seen: seen,
    });
    if (!error) return { ok: true };
    if (error.message === "contact_not_found")
      return { ok: false, error: "notFound" };
    if (error.message === "contact_amount_invalid")
      return { ok: false, error: "invalidAmount" };
    if (error.message === "contact_opening_changed")
      return { ok: false, error: "openingChanged" };
    // Anything else (a cashier: 42501) is not expected here.
    throw error;
  }
}
