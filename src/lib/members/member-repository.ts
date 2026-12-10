import type { Role } from "@/lib/permissions";

// T-ACC-14: the people in a shop, for the Staff page. Only an OWNER sees
// the list or changes it (PRD 01 Roles: staff.manage). The database is the
// real check: RLS on shop_members, and the keep_one_owner trigger.

export type Member = {
  id: string; // the shop_members row
  name: string | null; // full name from sign-up (they can change it)
  email: string; // can't be faked, so the page always shows it
  role: Role;
  joinedAt: Date;
  isMe: boolean;
};

/** Roles the Staff page may give. Making someone an owner isn't offered. */
export type StaffRole = "manager" | "cashier";

export type MemberError = "notFound" | "lastOwner";
export type MemberResult = { ok: true } | { ok: false; error: MemberError };

export interface MemberRepository {
  /** The shop's members, oldest first. Empty unless you are its owner. */
  list(shopId: string): Promise<Member[]>;
  changeRole(
    shopId: string,
    memberId: string,
    role: StaffRole,
  ): Promise<MemberResult>;
  /** They lose access at once: their next request finds no shop. */
  remove(shopId: string, memberId: string): Promise<MemberResult>;
}
