import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-ACC-5: roles are enforced by the DATABASE, not only by hidden buttons.
//   shop A: Ahmed (owner), Mai (manager), Karim (cashier)
//   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, mai: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;

const roleOf = async (user: TestUser) =>
  rowsOf(
    await asAdmin(
      "GET",
      `shop_members?select=role&shop_id=eq.${shopA}&user_id=eq.${user.id}`,
    ),
  )[0]?.role;

beforeAll(async () => {
  [ahmed, mai, karim, mona] = await Promise.all(
    ["ahmed", "mai", "karim", "mona"].map((n) =>
      createUser(`roles-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Roles A ${run}` },
    { name: `Roles B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  const members = await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: mai.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  expect(members.status, JSON.stringify(members.body)).toBe(201);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, mai, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("only an owner of the shop can change roles", () => {
  it("1. the owner can change a cashier's role", async () => {
    const res = await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { role: "manager" },
    );
    expect(res.status).toBe(200);
    expect(await roleOf(karim)).toBe("manager");

    await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { role: "cashier" },
    );
    expect(await roleOf(karim)).toBe("cashier");
  });

  it("2. a manager cannot change roles", async () => {
    await asUser(
      mai,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { role: "manager" },
    );
    expect(await roleOf(karim)).toBe("cashier");
  });

  it("3. a cashier cannot promote himself (calling the API directly)", async () => {
    await asUser(
      karim,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { role: "owner" },
    );
    expect(await roleOf(karim)).toBe("cashier");
  });

  it("4. another shop's owner cannot change roles here", async () => {
    await asUser(
      mona,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { role: "owner" },
    );
    expect(await roleOf(karim)).toBe("cashier");
  });

  it("5. the owner can only change the role, not move or swap a membership", async () => {
    const moveShop = await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { shop_id: shopB },
    );
    expect([401, 403]).toContain(moveShop.status);

    const swapUser = await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
      { user_id: mona.id },
    );
    expect([401, 403]).toContain(swapUser.status);
    expect(await roleOf(karim)).toBe("cashier");
  });
});

describe("only an owner can remove staff", () => {
  it("6. a manager cannot remove the owner", async () => {
    await asUser(
      mai,
      "DELETE",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${ahmed.id}`,
    );
    expect(await roleOf(ahmed)).toBe("owner");
  });

  it("7. another shop's owner cannot remove staff here", async () => {
    await asUser(
      mona,
      "DELETE",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
    );
    expect(await roleOf(karim)).toBe("cashier");
  });
});

describe("a shop always keeps at least one owner", () => {
  it("8. the only owner cannot demote or remove himself", async () => {
    const demote = await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${ahmed.id}`,
      { role: "manager" },
    );
    expect(demote.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(demote.body)).toContain(
      "A shop needs at least one owner",
    );

    const remove = await asUser(
      ahmed,
      "DELETE",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${ahmed.id}`,
    );
    expect(remove.status).toBeGreaterThanOrEqual(400);
    expect(await roleOf(ahmed)).toBe("owner");
  });

  it("9. with a second owner, the first one can step down", async () => {
    await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${mai.id}`,
      { role: "owner" },
    );
    expect(await roleOf(mai)).toBe("owner");

    const stepDown = await asUser(
      ahmed,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${ahmed.id}`,
      { role: "manager" },
    );
    expect(stepDown.status).toBe(200);
    expect(await roleOf(ahmed)).toBe("manager");

    // Put things back: Mai (now owner) makes Ahmed owner again.
    await asUser(
      mai,
      "PATCH",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${ahmed.id}`,
      { role: "owner" },
    );
    expect(await roleOf(ahmed)).toBe("owner");
  });

  it("10. the owner can remove a cashier, who then sees nothing", async () => {
    const res = await asUser(
      ahmed,
      "DELETE",
      `shop_members?shop_id=eq.${shopA}&user_id=eq.${karim.id}`,
    );
    expect(res.status).toBe(200);
    expect(await roleOf(karim)).toBeUndefined();

    const shops = await asUser(karim, "GET", "shops?select=id");
    expect(shops.body).toEqual([]);
  });
});

describe("the has_role helper", () => {
  it("11. cannot be called over the API (private schema)", async () => {
    const res = await asUser(ahmed, "POST", "rpc/has_role", {});
    expect(res.status).toBe(404);
  });
});
