import { afterAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  deleteUser,
  findUserByEmail,
  rowsOf,
  signUp,
} from "@/test/local-supabase";

// T-ACC-3: signing up with a shop name creates the user, the shop and the
// owner membership in ONE transaction (a trigger on auth.users), so a failure
// leaves no user, no shop and no membership behind.
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
const email = (name: string) => `signup-${run}-${name}@example.com`;
const createdUsers: string[] = [];
const createdShops: string[] = [];

afterAll(async () => {
  if (createdShops.length)
    await asAdmin("DELETE", `shops?id=in.(${createdShops.join(",")})`);
  await Promise.all(createdUsers.map(deleteUser));
});

describe("sign-up with a shop name", () => {
  it("1. creates the shop and makes the new user its owner", async () => {
    const shopName = `Ahmed Mobile ${run}`;
    const res = await signUp(email("owner"), {
      full_name: "Ahmed",
      shop_name: shopName,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const user = res.user!;
    createdUsers.push(user.id);

    // Seen through RLS with the user's own session, like the app will.
    const shops = rowsOf(await asUser(user, "GET", "shops?select=id,name"));
    expect(shops.map((s) => s.name)).toEqual([shopName]);
    createdShops.push(shops[0].id as string);

    const members = rowsOf(
      await asUser(user, "GET", "shop_members?select=user_id,role"),
    );
    expect(members).toEqual([{ user_id: user.id, role: "owner" }]);
  });

  it("2. trims spaces around the shop name", async () => {
    const res = await signUp(email("spaces"), { shop_name: `  Mona ${run}  ` });
    expect(res.status).toBe(200);
    createdUsers.push(res.user!.id);

    const shops = rowsOf(
      await asUser(res.user!, "GET", "shops?select=id,name"),
    );
    expect(shops.map((s) => s.name)).toEqual([`Mona ${run}`]);
    createdShops.push(shops[0].id as string);
  });
});

describe("a failed sign-up leaves nothing behind", () => {
  it("3. a 101-character shop name fails, with no user, shop or membership left", async () => {
    const tooLong = `${run}-`.padEnd(101, "x");
    const res = await signUp(email("toolong"), { shop_name: tooLong });

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await findUserByEmail(email("toolong"))).toBeNull();
    const shops = await asAdmin("GET", `shops?select=id&name=eq.${tooLong}`);
    expect(rowsOf(shops)).toEqual([]);
  });

  it("4. the error does not reveal table or constraint names", async () => {
    const res = await signUp(email("leak"), {
      shop_name: "y".repeat(101),
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/shops|shop_members|constraint|check/i);
  });
});

describe("sign-up without a shop name (the future invite path)", () => {
  it("5. creates the user with no shop", async () => {
    const res = await signUp(email("noshop"));
    expect(res.status).toBe(200);
    createdUsers.push(res.user!.id);

    const shops = await asUser(res.user!, "GET", "shops?select=id");
    expect(shops.status).toBe(200);
    expect(shops.body).toEqual([]);
  });
});

describe("the trigger function", () => {
  it("6. cannot be called over the API", async () => {
    const res = await asUser(null, "POST", "rpc/handle_new_user", {});
    expect(res.status).toBe(404);
  });
});

describe("password rules in Supabase Auth itself", () => {
  it("7. refuses a 7-character password, even if the form check is skipped", async () => {
    const res = await signUp(
      email("short"),
      { shop_name: `Short ${run}` },
      "1234567",
    );
    expect(res.status).toBe(422);
    expect(await findUserByEmail(email("short"))).toBeNull();
  });
});
