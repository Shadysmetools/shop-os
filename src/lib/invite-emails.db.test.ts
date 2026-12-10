import { createHash, randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  userMetadataOf,
  type TestUser,
} from "@/test/local-supabase";

// T-ACC-16: a real invite email ("Ahmed invited you to <shop> as Cashier")
// and at most 20 invites a day per shop.
//   invite_email(token): the details for the email, for whoever holds the
//   link (anonymous too: an old email link means you aren't logged in).
//   If the invitee already has an account, the details are also written on
//   it, because Supabase's email template can only read the account.
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
const emailOf = (n: string) => `inve-${run}-${n}@example.com`;
const newToken = () => randomBytes(32).toString("base64url");
const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

let ahmed: TestUser, mona: TestUser, sara: TestUser;
let shopA: string, shopB: string, shopC: string;
const shopAName = `Ahmed <b>Mobile</b> & "Co" ${run}`;

async function invite(as: TestUser, shopId: string, email: string) {
  const token = newToken();
  const res = await asUser(as, "POST", "invites", {
    shop_id: shopId,
    email,
    role: "cashier",
    token_hash: hashOf(token),
  });
  return { token, res };
}

const details = (token: string, as: TestUser | null = null) =>
  asUser(as, "POST", "rpc/invite_email", { p_token: token });

beforeAll(async () => {
  [ahmed, mona, sara] = await Promise.all([
    createUser(emailOf("ahmed"), "Ahmed Ali"),
    createUser(emailOf("mona")),
    createUser(emailOf("sara")),
  ]);
  const shops = await asAdmin("POST", "shops", [
    { name: shopAName },
    { name: `Limit B ${run}` },
    { name: `Limit C ${run}` },
  ]);
  [shopA, shopB, shopC] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
    { shop_id: shopC, user_id: mona.id, role: "owner" },
  ]);
});

afterAll(async () => {
  if (shopA)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB},${shopC})`);
  await Promise.all([ahmed, mona, sara].map((u) => u && deleteUser(u.id)));
});

describe("invite_email", () => {
  it("gives the email details to whoever holds the link, even logged out", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("new-person"));
    const rows = rowsOf(await details(token));
    expect(rows).toEqual([
      {
        email: emailOf("new-person"),
        shop_name: `Ahmed bMobile/b  Co ${run}`,
        role: "cashier",
        invited_by: "Ahmed Ali",
      },
    ]);
  });

  it("writes the details on an existing account, without HTML characters", async () => {
    const { token } = await invite(ahmed, shopA, sara.email);
    expect(rowsOf(await details(token))).toHaveLength(1);
    const meta = await userMetadataOf(sara.id);
    expect(meta).toMatchObject({
      invite_shop: `Ahmed bMobile/b  Co ${run}`,
      invite_by: "Ahmed Ali",
      invite_role_en: "Cashier",
      invite_role_ar: "كاشير",
    });
    expect(String(meta.invite_shop)).not.toMatch(/[<>&"']/);
  });

  it("no name on the inviter's account: their email instead", async () => {
    const { token } = await invite(mona, shopB, emailOf("x"));
    expect(rowsOf(await details(token))[0]?.invited_by).toBe(mona.email);
  });

  it("a wrong, expired or used link: nothing", async () => {
    expect(rowsOf(await details(newToken()))).toEqual([]);
    const expired = await invite(ahmed, shopA, emailOf("expired"));
    await asAdmin("PATCH", `invites?token_hash=eq.${hashOf(expired.token)}`, {
      expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    expect(rowsOf(await details(expired.token))).toEqual([]);
    const used = await invite(ahmed, shopA, emailOf("used"));
    await asAdmin("PATCH", `invites?token_hash=eq.${hashOf(used.token)}`, {
      accepted_at: new Date().toISOString(),
    });
    expect(rowsOf(await details(used.token))).toEqual([]);
  });
});

describe("20 invites a day per shop", () => {
  it("the 21st is refused; cancelling doesn't give one back; other shops aren't affected", async () => {
    for (let i = 1; i <= 19; i++) {
      const { res } = await invite(mona, shopC, emailOf(`c${i}`));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    // Cancel one: it was still sent today, so it still counts.
    const { res: twentieth } = await invite(mona, shopC, emailOf("c20"));
    expect(twentieth.status).toBe(201);
    await asUser(mona, "DELETE", `invites?email=eq.${emailOf("c20")}`);

    const { res: over } = await invite(mona, shopC, emailOf("c21"));
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body)).toMatch(/daily invite limit/i);
    // Shop B (same owner) still can.
    const { res: other } = await invite(mona, shopB, emailOf("b-ok"));
    expect(other.status).toBe(201);
  });
});

// Review fix: one invite link mustn't be able to use up the project's email
// quota. At most one email a minute per invite, and 5 in all.
describe("invite_email: how often", () => {
  const sentAgo = (token: string, ms: number) =>
    asAdmin("PATCH", `invites?token_hash=eq.${hashOf(token)}`, {
      email_sent_at: new Date(Date.now() - ms).toISOString(),
    });

  it("again within a minute: too soon", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("soon"));
    expect(rowsOf(await details(token))).toHaveLength(1);
    const again = await details(token);
    expect(again.status).toBe(400);
    expect(JSON.stringify(again.body)).toMatch(/too soon/i);
  });

  it("a sixth email for one invite: too many (ask for a new invite)", async () => {
    const { token } = await invite(ahmed, shopA, emailOf("many"));
    for (let i = 1; i <= 5; i++) {
      expect(rowsOf(await details(token)), `send ${i}`).toHaveLength(1);
      await sentAgo(token, 61_000);
    }
    const sixth = await details(token);
    expect(sixth.status).toBe(400);
    expect(JSON.stringify(sixth.body)).toMatch(/too many/i);
  });

  it("only the invited account gets the details", async () => {
    const { token } = await invite(mona, shopB, sara.email);
    const before = await userMetadataOf(mona.id);
    expect(rowsOf(await details(token))).toHaveLength(1);
    expect(await userMetadataOf(mona.id)).toEqual(before);
  });
});
