import { describe, expect, it } from "vitest";

import type { Role } from "@/lib/permissions";

import type { MemberRepository } from "./member-repository";

// The rules EVERY MemberRepository must follow: the fake (pnpm test) and the
// real database (pnpm test:db) run these same tests (T-ACC-14).

export type MemberContractSetup = {
  repo: MemberRepository; // logged in as the shop's only owner
  shopId: string;
  myMemberId: string; // that owner's own row
  /** A new member of the shop, with this name and role. Returns the row id. */
  addMember(role: Role, name: string): Promise<string>;
  /** The same shop, logged in as a manager. */
  managerRepo: MemberRepository;
  /** A member of ANOTHER shop, and that shop's owner. */
  otherShopMemberId: string;
  otherShopOwnerRepo: MemberRepository;
};

export function memberRepositoryContract(
  name: string,
  setup: () => MemberContractSetup,
) {
  describe(`${name}: MemberRepository rules`, () => {
    it("the owner lists members: name, email, role, joined, oldest first", async () => {
      const s = setup();
      const id = await s.addMember("cashier", "Sara Cashier");
      const members = await s.repo.list(s.shopId);
      const me = members.find((m) => m.id === s.myMemberId);
      const sara = members.find((m) => m.id === id);
      expect(me).toMatchObject({ role: "owner", isMe: true });
      expect(sara).toMatchObject({
        name: "Sara Cashier",
        role: "cashier",
        isMe: false,
      });
      expect(sara!.email).toMatch(/@/);
      expect(sara!.joinedAt).toBeInstanceOf(Date);
      const ids = members.map((m) => m.id);
      expect(ids.indexOf(s.myMemberId)).toBeLessThan(ids.indexOf(id));
    });

    it("cashier -> manager -> cashier", async () => {
      const s = setup();
      const id = await s.addMember("cashier", "Sara");
      expect(await s.repo.changeRole(s.shopId, id, "manager")).toEqual({
        ok: true,
      });
      const role = async () =>
        (await s.repo.list(s.shopId)).find((m) => m.id === id)?.role;
      expect(await role()).toBe("manager");
      await s.repo.changeRole(s.shopId, id, "cashier");
      expect(await role()).toBe("cashier");
    });

    it("remove: gone from the list", async () => {
      const s = setup();
      const id = await s.addMember("manager", "Omar");
      expect(await s.repo.remove(s.shopId, id)).toEqual({ ok: true });
      const ids = (await s.repo.list(s.shopId)).map((m) => m.id);
      expect(ids).not.toContain(id);
      expect(await s.repo.remove(s.shopId, id)).toEqual({
        ok: false,
        error: "notFound",
      });
    });

    it("the last owner can't be demoted or removed", async () => {
      const s = setup();
      const lastOwner = { ok: false, error: "lastOwner" };
      expect(
        await s.repo.changeRole(s.shopId, s.myMemberId, "manager"),
      ).toEqual(lastOwner);
      expect(await s.repo.remove(s.shopId, s.myMemberId)).toEqual(lastOwner);
      const me = (await s.repo.list(s.shopId)).find(
        (m) => m.id === s.myMemberId,
      );
      expect(me?.role).toBe("owner");
    });

    it("with a co-owner: demoting or removing an owner is fine", async () => {
      const s = setup();
      const first = await s.addMember("owner", "Co Owner 1");
      expect(await s.repo.changeRole(s.shopId, first, "manager")).toEqual({
        ok: true,
      });
      const second = await s.addMember("owner", "Co Owner 2");
      expect(await s.repo.remove(s.shopId, second)).toEqual({ ok: true });
    });

    it("another shop's owner sees none of our members", async () => {
      const s = setup();
      expect(await s.otherShopOwnerRepo.list(s.shopId)).toEqual([]);
    });

    it("another shop's member: notFound, nothing changes", async () => {
      const s = setup();
      const notFound = { ok: false, error: "notFound" };
      expect(
        await s.repo.changeRole(s.shopId, s.otherShopMemberId, "cashier"),
      ).toEqual(notFound);
      expect(await s.repo.remove(s.shopId, s.otherShopMemberId)).toEqual(
        notFound,
      );
    });

    it("a manager sees no list and can't change or remove anyone", async () => {
      const s = setup();
      const id = await s.addMember("cashier", "Sara");
      expect(await s.managerRepo.list(s.shopId)).toEqual([]);
      const notFound = { ok: false, error: "notFound" };
      expect(await s.managerRepo.changeRole(s.shopId, id, "manager")).toEqual(
        notFound,
      );
      expect(await s.managerRepo.remove(s.shopId, id)).toEqual(notFound);
      const sara = (await s.repo.list(s.shopId)).find((m) => m.id === id);
      expect(sara?.role).toBe("cashier");
    });
  });
}
