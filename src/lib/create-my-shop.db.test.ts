import { afterAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-ACC-9: someone who signs in with Google for the first time has no shop
// (Google sends no shop name). /welcome asks for one, once, and calls
// create_my_shop: the shop and the owner membership together, the same
// rules as the email sign-up trigger. Needs `pnpm db:start`.

const run = crypto.randomUUID().slice(0, 8);
const users: TestUser[] = [];
const newUser = async (name: string) => {
  const user = await createUser(`welcome-${run}-${name}@example.com`);
  users.push(user);
  return user;
};
const createMyShop = (user: TestUser | null, name: unknown) =>
  asUser(user, "POST", "rpc/create_my_shop", { p_name: name });
const shopsOf = async (user: TestUser) =>
  rowsOf(
    await asAdmin(
      "GET",
      `shop_members?select=role,shops(name)&user_id=eq.${user.id}`,
    ),
  );

afterAll(async () => {
  for (const user of users) {
    const ids = rowsOf(
      await asAdmin("GET", `shop_members?select=shop_id&user_id=eq.${user.id}`),
    ).map((m) => m.shop_id);
    if (ids.length) await asAdmin("DELETE", `shops?id=in.(${ids.join(",")})`);
    await deleteUser(user.id);
  }
});

describe("create_my_shop", () => {
  it("creates my shop with me as its owner, name trimmed", async () => {
    const me = await newUser("first");
    const made = await createMyShop(me, "  Google Shop  ");
    expect(made.status).toBe(200);
    expect(typeof made.body).toBe("string"); // the new shop's id
    expect(await shopsOf(me)).toEqual([
      { role: "owner", shops: { name: "Google Shop" } },
    ]);
  });

  it("only once: someone who already belongs to a shop is refused", async () => {
    const me = await newUser("twice");
    expect((await createMyShop(me, "One")).status).toBe(200);
    const again = await createMyShop(me, "Two");
    expect(again.status).toBe(400);
    expect(await shopsOf(me)).toHaveLength(1);
  });

  it("two taps at the same time still make one shop", async () => {
    const me = await newUser("race");
    const results = await Promise.all([
      createMyShop(me, "Race A"),
      createMyShop(me, "Race B"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await shopsOf(me)).toHaveLength(1);
  });

  it.each<[string | null, string]>([
    ["", "empty"],
    ["   ", "only spaces"],
    ["x".repeat(101), "longer than 100"],
    [null, "missing"],
  ])("a bad name (%s) is refused and creates nothing: %s", async (name) => {
    const me = await newUser(`bad-${crypto.randomUUID().slice(0, 4)}`);
    expect((await createMyShop(me, name)).status).toBe(400);
    expect(await shopsOf(me)).toEqual([]);
  });

  it("logged out: refused", async () => {
    expect((await createMyShop(null, "Nobody's shop")).status).toBe(401);
  });
});
