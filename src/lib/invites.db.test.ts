import { createHash, randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-ACC-6: owners invite staff by email; the invitee joins with one click.
//   shop A: Ahmed (owner), Mai (manager), Karim (cashier)
//   shop B: Mona (owner)
//   Sara and Omar: invitees with no shop yet.
// The app makes a random token, emails it in a link, and stores only its
// SHA-256 hash. These tests do the same.
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
const emailOf = (n: string) => `inv-${run}-${n}@example.com`;
const newToken = () => randomBytes(32).toString("base64url");
const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

let ahmed: TestUser, mai: TestUser, karim: TestUser, mona: TestUser;
let sara: TestUser, omar: TestUser;
let shopA: string, shopB: string;

async function invite(
  as: TestUser,
  shopId: string,
  email: string,
  role = "cashier",
) {
  const token = newToken();
  const res = await asUser(as, "POST", "invites", {
    shop_id: shopId,
    email,
    role,
    token_hash: hashOf(token),
  });
  return { token, res };
}

const accept = (as: TestUser, token: string) =>
  asUser(as, "POST", "rpc/accept_invite", { p_token: token });

const membershipOf = async (user: TestUser, shopId: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `shop_members?select=role&shop_id=eq.${shopId}&user_id=eq.${user.id}`,
    ),
  )[0]?.role;

beforeAll(async () => {
  [ahmed, mai, karim, mona, sara, omar] = await Promise.all(
    ["ahmed", "mai", "karim", "mona", "sara", "omar"].map((n) =>
      createUser(emailOf(n)),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Invites A ${run}` },
    { name: `Invites B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: mai.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, mai, karim, mona, sara, omar]
      .filter(Boolean)
      .map((u) => deleteUser(u.id)),
  );
});

describe("who can invite", () => {
  it("1. the owner creates an invite with a 7-day expiry, storing only the hash", async () => {
    const { token, res } = await invite(ahmed, shopA, emailOf("sara"));
    expect(res.status, JSON.stringify(res.body)).toBe(201);

    const row = rowsOf(res)[0];
    expect(row.token_hash).toBe(hashOf(token));
    expect(row.token_hash).not.toBe(token);
    expect(row.invited_by).toBe(ahmed.id);
    const days =
      (new Date(row.expires_at as string).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });

  it("2. a manager, a cashier or another shop's owner cannot invite", async () => {
    for (const user of [mai, karim, mona]) {
      // return=minimal: test the INSERT rule alone. Asking for the row back
      // would also need the owner-only READ rule, which could hide a wrongly
      // allowed insert (it did, before this test was fixed).
      const res = await asUser(
        user,
        "POST",
        "invites",
        {
          shop_id: shopA,
          email: emailOf("nope"),
          role: "cashier",
          token_hash: hashOf(newToken()),
        },
        "return=minimal",
      );
      expect([401, 403], user.email).toContain(res.status);
    }
    const created = await asAdmin(
      "GET",
      `invites?select=id&email=eq.${emailOf("nope")}`,
    );
    expect(rowsOf(created)).toEqual([]);
  });

  it("3. staff can't be invited as owner", async () => {
    const { res } = await invite(ahmed, shopA, emailOf("boss"), "owner");
    expect(res.status).toBe(400);
  });

  it("4. only the owner sees and cancels the shop's pending invites", async () => {
    const { res } = await invite(ahmed, shopA, emailOf("cancel-me"));
    const id = rowsOf(res)[0].id;

    for (const user of [mai, karim, mona]) {
      const seen = await asUser(user, "GET", `invites?select=id&id=eq.${id}`);
      expect(rowsOf(seen), user.email).toEqual([]);
      await asUser(user, "DELETE", `invites?id=eq.${id}`);
    }
    expect(
      rowsOf(await asAdmin("GET", `invites?select=id&id=eq.${id}`)),
    ).toHaveLength(1);

    const own = await asUser(ahmed, "GET", `invites?select=id&id=eq.${id}`);
    expect(rowsOf(own)).toHaveLength(1);
    await asUser(ahmed, "DELETE", `invites?id=eq.${id}`);
    expect(
      rowsOf(await asAdmin("GET", `invites?select=id&id=eq.${id}`)),
    ).toEqual([]);
  });
});

describe("accepting an invite", () => {
  it("5. the invitee sees who invited them before joining", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("omar"), "manager");
    const res = await asUser(omar, "POST", "rpc/get_invite", {
      p_token: token,
    });
    expect(res.status).toBe(200);
    expect(rowsOf(res)[0]).toMatchObject({
      shop_name: `Invites A ${run}`,
      role: "manager",
      status: "valid",
    });
  });

  it("6. the invited person joins the shop with that role, once", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("sara"), "cashier");
    const res = await accept(sara, token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await membershipOf(sara, shopA)).toBe("cashier");

    // Sara now sees the shop through RLS, like any member.
    const shops = await asUser(sara, "GET", "shops?select=id");
    expect(rowsOf(shops).map((s) => s.id)).toEqual([shopA]);

    // 7. A used token fails and changes nothing.
    const again = await accept(sara, token);
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(again.body)).toContain("already been used");
  });

  it("8. an expired invite fails and nothing changes", async () => {
    const { token, res } = await invite(ahmed, shopA, emailOf("omar"));
    await asAdmin("PATCH", `invites?id=eq.${rowsOf(res)[0].id}`, {
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });

    const out = await accept(omar, token);
    expect(out.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(out.body)).toContain("expired");
    expect(await membershipOf(omar, shopA)).toBeUndefined();
  });

  it("9. someone else can't use a forwarded link", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("omar"));
    const out = await accept(mona, token);
    expect(out.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(out.body)).toContain("another email");
    expect(await membershipOf(mona, shopA)).toBeUndefined();
  });

  it("10. an unknown token fails", async () => {
    const out = await accept(omar, newToken());
    expect(out.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(out.body)).toContain("not found");
  });

  it("11. an existing member can't join twice", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("karim"));
    const out = await accept(karim, token);
    expect(out.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(out.body)).toContain("already a member");
    expect(await membershipOf(karim, shopA)).toBe("cashier");
  });

  it("12. anonymous visitors can't read or accept invites", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("anon"));
    const read = await asUser(null, "POST", "rpc/get_invite", {
      p_token: token,
    });
    const join = await asUser(null, "POST", "rpc/accept_invite", {
      p_token: token,
    });
    expect([401, 403]).toContain(read.status);
    expect([401, 403]).toContain(join.status);
  });
});

describe("what an owner may set", () => {
  it("13. expiry, inviter and accepted come from the database, not the request", async () => {
    for (const extra of [
      { expires_at: "2099-01-01T00:00:00Z" },
      { accepted_at: new Date().toISOString() },
      { invited_by: mona.id },
    ]) {
      const res = await asUser(
        ahmed,
        "POST",
        "invites",
        {
          shop_id: shopA,
          email: emailOf("sneaky"),
          role: "cashier",
          token_hash: hashOf(newToken()),
          ...extra,
        },
        "return=minimal",
      );
      expect([401, 403], JSON.stringify(extra)).toContain(res.status);
    }
  });
});
