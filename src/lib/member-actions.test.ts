import { beforeEach, describe, expect, it, vi } from "vitest";

// T-ACC-14: the Staff page's change-role and remove actions, without a
// database or Next. Who is logged in and the repository are replaced.
const membership = vi.hoisted(() => ({
  current: null as null | { role: string; shop: { id: string } },
}));
const repo = vi.hoisted(() => ({
  changeRole: vi.fn(),
  remove: vi.fn(),
}));
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
  getMyMembership: async () => membership.current,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/members/supabase-member-repository", () => ({
  SupabaseMemberRepository: vi.fn(function () {
    return repo;
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));

const { changeRoleAction, removeMemberAction } =
  await import("./member-actions");

const owner = { role: "owner", shop: { id: "shop-a" } };
const memberId = "5a000000-0000-4000-8000-0000000000b1";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  membership.current = owner;
  repo.changeRole.mockResolvedValue({ ok: true });
  repo.remove.mockResolvedValue({ ok: true });
});

describe("changeRoleAction", () => {
  it.each([
    ["a manager", { ...owner, role: "manager" }],
    ["a cashier", { ...owner, role: "cashier" }],
    ["someone with no shop", null],
  ])("refuses %s before touching the database", async (_, who) => {
    membership.current = who;
    expect(
      await changeRoleAction({}, form({ memberId, role: "manager" })),
    ).toEqual({ formError: "notAllowed" });
    expect(repo.changeRole).not.toHaveBeenCalled();
  });

  it.each([
    ["owner", { memberId, role: "owner" }],
    ["a made-up role", { memberId, role: "admin" }],
    ["a bad id", { memberId: "../x", role: "manager" }],
  ])("refuses %s: nothing called", async (_, fields) => {
    expect(await changeRoleAction({}, form(fields))).toEqual({
      formError: "generic",
    });
    expect(repo.changeRole).not.toHaveBeenCalled();
  });

  it("saves in the owner's own shop and refreshes the page", async () => {
    expect(
      await changeRoleAction({}, form({ memberId, role: "manager" })),
    ).toEqual({ saved: true });
    expect(repo.changeRole).toHaveBeenCalledWith("shop-a", memberId, "manager");
    expect(revalidatePath).toHaveBeenCalledWith("/app/staff");
  });

  it("the last owner: a clear message", async () => {
    repo.changeRole.mockResolvedValue({ ok: false, error: "lastOwner" });
    expect(
      await changeRoleAction({}, form({ memberId, role: "cashier" })),
    ).toEqual({ formError: "lastOwner" });
  });

  it("a database failure: a general message, logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.changeRole.mockRejectedValue(new Error("down"));
    expect(
      await changeRoleAction({}, form({ memberId, role: "cashier" })),
    ).toEqual({ formError: "generic" });
    expect(log).toHaveBeenCalled();
  });
});

describe("removeMemberAction", () => {
  it("refuses a manager", async () => {
    membership.current = { ...owner, role: "manager" };
    expect(await removeMemberAction({}, form({ memberId }))).toEqual({
      formError: "notAllowed",
    });
    expect(repo.remove).not.toHaveBeenCalled();
  });

  it("removes from the owner's own shop and refreshes the page", async () => {
    expect(await removeMemberAction({}, form({ memberId }))).toEqual({
      removed: true,
    });
    expect(repo.remove).toHaveBeenCalledWith("shop-a", memberId);
    expect(revalidatePath).toHaveBeenCalledWith("/app/staff");
  });

  it.each(["lastOwner", "notFound"])("%s: says so", async (error) => {
    repo.remove.mockResolvedValue({ ok: false, error });
    expect(await removeMemberAction({}, form({ memberId }))).toEqual({
      formError: error,
    });
  });
});
