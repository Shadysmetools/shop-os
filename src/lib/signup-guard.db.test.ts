import { afterAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  emailLinkToken,
  findUserByEmail,
  passwordCheck,
  verifyEmailSession,
  verifyEmailToken,
} from "@/test/local-supabase";

// T-ACC-13: wipe_unconfirmed_password(user_id) blanks the password of an
// account whose email isn't confirmed yet, WITHOUT cancelling the code that
// was just emailed. Only the server's secret key may call it.
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
const email = (name: string) => `guard-${run}-${name}@example.com`;
const password = "first-pass-1";
const created: string[] = [];

afterAll(async () => {
  await Promise.all(created.map(deleteUser));
});

async function unconfirmed(name: string) {
  const address = email(name);
  const token = await emailLinkToken("signup", address, {
    password,
    data: { shop_name: `Guard ${run}` },
  });
  const user = await findUserByEmail(address);
  created.push(user!.id);
  return { address, token, id: user!.id as string };
}

const wipe = (id: string) =>
  asAdmin("POST", "rpc/wipe_unconfirmed_password", { p_user_id: id });

describe("wipe_unconfirmed_password", () => {
  it("unconfirmed: the old password stops working, the emailed code still works", async () => {
    const { address, token, id } = await unconfirmed("pending");
    expect(await passwordCheck(address, password)).toBe("email_not_confirmed");

    const res = await wipe(id);
    expect(res.status).toBe(200);
    expect(res.body).toBe(true);
    expect(await passwordCheck(address, password)).toBe("invalid_credentials");

    expect(await verifyEmailToken(token)).toBe(200);
    expect(await passwordCheck(address, password)).toBe("invalid_credentials");
  });

  it("confirmed: never touched", async () => {
    const { address, token, id } = await unconfirmed("confirmed");
    expect(await verifyEmailToken(token)).toBe(200);

    const res = await wipe(id);
    expect(res.body).toBe(false);
    expect(await passwordCheck(address, password)).toBe("ok");
  });

  it("an unknown id: nothing happens", async () => {
    const res = await wipe(crypto.randomUUID());
    expect(res.body).toBe(false);
  });

  it("visitors and logged-in users can't call it", async () => {
    const { address, id } = await unconfirmed("closed");
    const someone = await createUser(email("someone"));
    created.push(someone.id);

    for (const caller of [null, someone]) {
      const res = await asUser(
        caller,
        "POST",
        "rpc/wipe_unconfirmed_password",
        {
          p_user_id: id,
        },
      );
      expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
    }
    expect(await passwordCheck(address, password)).toBe("email_not_confirmed");
  });
});

describe("my_password_is_set (T-ACC-13 review)", () => {
  const ask = (user: Parameters<typeof asUser>[0]) =>
    asUser(user, "POST", "rpc/my_password_is_set", {});

  it("true with a password, false once wiped; only about yourself", async () => {
    const me = await createUser(email("me"));
    created.push(me.id);
    expect((await ask(me)).body).toBe(true);

    // Same database call the sign-up guard makes, on my account.
    await asAdmin("POST", "rpc/wipe_unconfirmed_password", {
      p_user_id: me.id,
    });
    // createUser confirms the email, so the wipe refused: still true.
    expect((await ask(me)).body).toBe(true);
  });

  it("a confirmed account whose password was wiped says false", async () => {
    const { address, token, id } = await unconfirmed("blank");
    await wipe(id);
    const session = await verifyEmailSession(token);
    expect(session.status).toBe(200);
    expect(
      (await ask({ id, email: address, token: session.token! })).body,
    ).toBe(false);
  });

  it("visitors can't call it", async () => {
    const res = await ask(null);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
