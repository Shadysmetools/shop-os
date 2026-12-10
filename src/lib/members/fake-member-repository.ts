import type { Role } from "@/lib/permissions";

import type {
  Member,
  MemberRepository,
  MemberResult,
  StaffRole,
} from "./member-repository";

// In-memory MemberRepository for unit tests (T-ACC-14). FakeMembers is the
// shared "table"; each FakeMemberRepository is one logged-in user, and
// follows the database's rules: only an owner of the shop sees or changes
// anything, and the last owner stays.

type Row = {
  id: string;
  shopId: string;
  userId: string;
  name: string;
  role: Role;
  joinedAt: Date;
};

export class FakeMembers {
  rows: Row[] = [];
  private tick = 0;

  add(shopId: string, userId: string, role: Role, name: string): string {
    const id = crypto.randomUUID();
    this.rows.push({
      id,
      shopId,
      userId,
      name,
      role,
      // Strictly increasing, so "oldest first" is well defined.
      joinedAt: new Date(Date.UTC(2026, 0, 1) + ++this.tick),
    });
    return id;
  }
}

export class FakeMemberRepository implements MemberRepository {
  constructor(
    private readonly db: FakeMembers,
    private readonly myUserId: string,
  ) {}

  async list(shopId: string): Promise<Member[]> {
    if (!this.isOwner(shopId)) return [];
    return this.db.rows
      .filter((r) => r.shopId === shopId)
      .map((r) => ({
        id: r.id,
        name: r.name,
        email: `${r.userId}@example.com`,
        role: r.role,
        joinedAt: r.joinedAt,
        isMe: r.userId === this.myUserId,
      }));
  }

  async changeRole(
    shopId: string,
    memberId: string,
    role: StaffRole,
  ): Promise<MemberResult> {
    const row = this.find(shopId, memberId);
    if (!row) return { ok: false, error: "notFound" };
    if (this.isLastOwner(row)) return { ok: false, error: "lastOwner" };
    row.role = role;
    return { ok: true };
  }

  async remove(shopId: string, memberId: string): Promise<MemberResult> {
    const row = this.find(shopId, memberId);
    if (!row) return { ok: false, error: "notFound" };
    if (this.isLastOwner(row)) return { ok: false, error: "lastOwner" };
    this.db.rows = this.db.rows.filter((r) => r !== row);
    return { ok: true };
  }

  // Like RLS: a row you may not change looks like one that doesn't exist.
  private find(shopId: string, memberId: string) {
    if (!this.isOwner(shopId)) return undefined;
    return this.db.rows.find((r) => r.id === memberId && r.shopId === shopId);
  }

  private isOwner(shopId: string) {
    return this.db.rows.some(
      (r) =>
        r.shopId === shopId && r.userId === this.myUserId && r.role === "owner",
    );
  }

  // Like the keep_one_owner trigger.
  private isLastOwner(row: Row) {
    return (
      row.role === "owner" &&
      !this.db.rows.some(
        (r) => r.shopId === row.shopId && r.role === "owner" && r !== row,
      )
    );
  }
}
