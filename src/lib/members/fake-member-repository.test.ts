import { FakeMemberRepository, FakeMembers } from "./fake-member-repository";
import { memberRepositoryContract } from "./member-repository.contract";

// One shared "database" for the fakes, like the real one: shop-a has an
// owner (me) and a manager; shop-b has its own member.
const db = new FakeMembers();
const myMemberId = db.add("shop-a", "me", "owner", "Ahmed");
db.add("shop-a", "manager-user", "manager", "Mona Manager");
const otherShopMemberId = db.add("shop-b", "other-user", "owner", "Mona");

memberRepositoryContract("fake", () => ({
  repo: new FakeMemberRepository(db, "me"),
  shopId: "shop-a",
  myMemberId,
  addMember: async (role, name) =>
    db.add("shop-a", crypto.randomUUID(), role, name),
  managerRepo: new FakeMemberRepository(db, "manager-user"),
  otherShopMemberId,
  otherShopOwnerRepo: new FakeMemberRepository(db, "other-user"),
}));
