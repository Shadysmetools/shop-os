import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-ACC-2: a user only sees the shops they belong to, and their colleagues.
// Two shops (Kickoff rule 1: "test it with two shops"):
//   shop A: Ahmed (owner), Karim (cashier)
//   shop B: Mona (owner)
//   Sara belongs to no shop.
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8); // unique names per run
let ahmed: TestUser, karim: TestUser, mona: TestUser, sara: TestUser;
let shopA: string, shopB: string;

beforeAll(async () => {
  [ahmed, karim, mona, sara] = await Promise.all(
    ["ahmed", "karim", "mona", "sara"].map((name) =>
      createUser(`rls-${run}-${name}@example.com`),
    ),
  );

  const shops = await asAdmin("POST", "shops", [
    { name: `Ahmed Mobile ${run}` },
    { name: `Mona Beauty ${run}` },
  ]);
  expect(shops.status, JSON.stringify(shops.body)).toBe(201);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);

  const members = await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  expect(members.status, JSON.stringify(members.body)).toBe(201);
});

afterAll(async () => {
  // Deleting a shop deletes its memberships too (on delete cascade).
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, karim, mona, sara].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

const ids = (rows: Record<string, unknown>[], key = "id") =>
  rows.map((r) => r[key]).sort();

describe("shops: you only see shops you belong to", () => {
  it("1. Ahmed sees only shop A", async () => {
    const res = await asUser(ahmed, "GET", "shops?select=id");
    expect(res.status).toBe(200);
    expect(ids(rowsOf(res))).toEqual([shopA]);
  });

  it("2. Mona sees only shop B", async () => {
    const res = await asUser(mona, "GET", "shops?select=id");
    expect(ids(rowsOf(res))).toEqual([shopB]);
  });

  it("3. Sara, with no shop, gets zero rows, not an error", async () => {
    const res = await asUser(sara, "GET", "shops?select=id");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("5. Ahmed asking for shop B by its id gets nothing", async () => {
    const res = await asUser(ahmed, "GET", `shops?select=id&id=eq.${shopB}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe("shop_members: you see your colleagues, never another shop's staff", () => {
  it("4. Ahmed sees the members of shop A only", async () => {
    const res = await asUser(
      ahmed,
      "GET",
      "shop_members?select=user_id,shop_id",
    );
    expect(res.status).toBe(200);
    expect(ids(rowsOf(res), "user_id")).toEqual([ahmed.id, karim.id].sort());
    expect(rowsOf(res).every((m) => m.shop_id === shopA)).toBe(true);
  });

  it("4b. Mona does not see Ahmed or Karim", async () => {
    const res = await asUser(mona, "GET", "shop_members?select=user_id");
    expect(ids(rowsOf(res), "user_id")).toEqual([mona.id]);
  });
});

describe("no anonymous reading", () => {
  it("6. a visitor who is not logged in gets no shops and no members", async () => {
    for (const table of ["shops", "shop_members"]) {
      const res = await asUser(null, "GET", `${table}?select=*`);
      expect(res.status, table).not.toBe(500);
      expect(rowsOf(res), table).toEqual([]);
    }
  });
});

describe("no writes yet (later tickets open them one by one)", () => {
  it("7a. Ahmed cannot create a shop or add himself to shop B", async () => {
    const shop = await asUser(ahmed, "POST", "shops", {
      name: `Sneaky ${run}`,
    });
    expect([401, 403]).toContain(shop.status);

    const join = await asUser(ahmed, "POST", "shop_members", {
      shop_id: shopB,
      user_id: ahmed.id,
      role: "owner",
    });
    expect([401, 403]).toContain(join.status);
  });

  it("7b. Ahmed cannot rename or delete shop B, or remove Mona", async () => {
    await asUser(ahmed, "PATCH", `shops?id=eq.${shopB}`, { name: "Hacked" });
    await asUser(ahmed, "DELETE", `shops?id=eq.${shopB}`);
    await asUser(ahmed, "DELETE", `shop_members?shop_id=eq.${shopB}`);

    const shopRow = await asAdmin("GET", `shops?select=name&id=eq.${shopB}`);
    expect(rowsOf(shopRow)).toEqual([{ name: `Mona Beauty ${run}` }]);
    const monaRow = await asAdmin(
      "GET",
      `shop_members?select=user_id&shop_id=eq.${shopB}`,
    );
    expect(ids(rowsOf(monaRow), "user_id")).toEqual([mona.id]);
  });

  // Owners may change roles since T-ACC-5 (see roles.db.test.ts); a cashier
  // still may not.
  it("7c. Karim (cashier) cannot change roles, not even his own", async () => {
    await asUser(karim, "PATCH", `shop_members?user_id=eq.${karim.id}`, {
      role: "owner",
    });

    const karimRow = await asAdmin(
      "GET",
      `shop_members?select=role&user_id=eq.${karim.id}`,
    );
    expect(rowsOf(karimRow)).toEqual([{ role: "cashier" }]);
  });

  // Since T-ACC-7 an owner may rename his shop (settings.db.test.ts); a
  // cashier still may not, and nobody may delete a shop.
  it("7d. Karim (cashier) cannot rename the shop, and Ahmed cannot delete it", async () => {
    await asUser(karim, "PATCH", `shops?id=eq.${shopA}`, { name: "Renamed" });
    await asUser(ahmed, "DELETE", `shops?id=eq.${shopA}`);

    const shopRow = await asAdmin("GET", `shops?select=name&id=eq.${shopA}`);
    expect(rowsOf(shopRow)).toEqual([{ name: `Ahmed Mobile ${run}` }]);
  });
});

describe("the is_member helper", () => {
  it("8. cannot be called over the API (it lives in the private schema)", async () => {
    const res = await asUser(ahmed, "POST", "rpc/is_member", {
      p_shop_id: shopB,
    });
    expect(res.status).toBe(404);
  });
});

describe("a removed member loses access at once", () => {
  it("9. after Karim is removed from shop A, his next request returns nothing", async () => {
    const before = await asUser(karim, "GET", "shops?select=id");
    expect(ids(rowsOf(before))).toEqual([shopA]);

    await asAdmin("DELETE", `shop_members?user_id=eq.${karim.id}`);

    const after = await asUser(karim, "GET", "shops?select=id");
    expect(after.status).toBe(200);
    expect(after.body).toEqual([]);
  });
});

describe("shop details have length limits (the database's last defence)", () => {
  it("10. refuses a phone over 20 characters or an address over 200", async () => {
    const longPhone = await asAdmin("POST", "shops", {
      name: `Limits ${run}`,
      phone: "0".repeat(21),
    });
    expect(longPhone.status).toBe(400);

    const longAddress = await asAdmin("POST", "shops", {
      name: `Limits ${run}`,
      address: "a".repeat(201),
    });
    expect(longAddress.status).toBe(400);

    const okay = await asAdmin("POST", "shops", {
      name: `Limits ${run}`,
      phone: "0".repeat(20),
      address: "a".repeat(200),
    });
    expect(okay.status).toBe(201);
    await asAdmin("DELETE", `shops?id=eq.${rowsOf(okay)[0]?.id}`);
  });
});
