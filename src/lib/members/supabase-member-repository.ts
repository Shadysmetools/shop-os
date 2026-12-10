import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type { Role } from "@/lib/permissions";

import type {
  Member,
  MemberRepository,
  MemberResult,
  StaffRole,
} from "./member-repository";

// T-ACC-14: the real MemberRepository. Give it a client logged in as the
// user, so RLS applies: only a shop's owner may update or delete its
// shop_members rows, and the keep_one_owner trigger refuses to demote or
// remove the last owner. A row RLS hides is simply not changed (0 rows),
// which we report as notFound.

type MemberRow = {
  id: string;
  full_name: string | null;
  email: string;
  role: Role;
  joined_at: string;
  is_me: boolean;
};

// keep_one_owner raises this (P0001 is any plain RAISE, so check the text).
const isLastOwner = (error: PostgrestError) =>
  error.code === "P0001" && error.message.includes("at least one owner");

export class SupabaseMemberRepository implements MemberRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(shopId: string): Promise<Member[]> {
    const { data, error } = await this.supabase.rpc("shop_member_list", {
      p_shop_id: shopId,
    });
    if (error) throw error;
    return (data as MemberRow[]).map((row) => ({
      id: row.id,
      name: row.full_name,
      email: row.email,
      role: row.role,
      joinedAt: new Date(row.joined_at),
      isMe: row.is_me,
    }));
  }

  async changeRole(
    shopId: string,
    memberId: string,
    role: StaffRole,
  ): Promise<MemberResult> {
    const { data, error } = await this.supabase
      .from("shop_members")
      .update({ role })
      .eq("id", memberId)
      .eq("shop_id", shopId)
      .select("id");
    return this.result(data, error);
  }

  async remove(shopId: string, memberId: string): Promise<MemberResult> {
    const { data, error } = await this.supabase
      .from("shop_members")
      .delete()
      .eq("id", memberId)
      .eq("shop_id", shopId)
      .select("id");
    return this.result(data, error);
  }

  private result(
    data: unknown[] | null,
    error: PostgrestError | null,
  ): MemberResult {
    if (error && isLastOwner(error)) return { ok: false, error: "lastOwner" };
    if (error) throw error;
    return data?.length ? { ok: true } : { ok: false, error: "notFound" };
  }
}
