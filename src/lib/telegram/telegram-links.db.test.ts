import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-AI-2: link a shop to Telegram with a one-time code
// (migration 20270108090000). The bot side calls with the secret key, like
// the webhook does. Needs the local database: `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
// Made-up Telegram ids, different on every run.
let nextTelegramId =
  7_000_000_000 + Math.floor(Math.random() * 1_000_000) * 100;
const newTelegramId = () => nextTelegramId++;

let owner: TestUser, manager: TestUser, outsider: TestUser;
let shopId: string;
const shopName = `Telegram ${run}`;

const newCode = async (user = owner) => {
  const res = await asUser(user, "POST", "rpc/create_telegram_link_code", {
    p_shop_id: shopId,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { code: string; expires_at: string }[])[0];
};
const link = async (code: string, telegramId: number, chatId = telegramId) => {
  const res = await asAdmin("POST", "rpc/link_telegram_chat", {
    p_code: code,
    p_telegram_user_id: telegramId,
    p_chat_id: chatId,
    p_username: "omar_shop",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { status: string; shop_name: string | null }[])[0];
};
const linkFor = async (telegramId: number) =>
  rowsOf(
    await asAdmin("POST", "rpc/telegram_link_for", {
      p_telegram_user_id: telegramId,
    }),
  );
const unlink = () =>
  asUser(owner, "POST", "rpc/unlink_telegram", { p_shop_id: shopId });

beforeAll(async () => {
  [owner, manager, outsider] = await Promise.all([
    createUser(`tg-${run}-owner@example.com`, "Omar Owner"),
    createUser(`tg-${run}-manager@example.com`, "Hoda Manager"),
    createUser(`tg-${run}-outsider@example.com`, "Sami Outsider"),
  ]);
  const shops = await asAdmin("POST", "shops", { name: shopName });
  shopId = (shops.body as { id: string }[])[0].id;
  await asAdmin("POST", "shop_members", [
    { shop_id: shopId, user_id: owner.id, role: "owner" },
    { shop_id: shopId, user_id: manager.id, role: "manager" },
  ]);
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=eq.${shopId}`);
  await Promise.all([owner, manager, outsider].map((u) => deleteUser(u.id)));
});

describe("the code", () => {
  it("the owner gets 6 digits that work for 10 minutes", async () => {
    const before = Date.now();
    const { code, expires_at } = await newCode();
    expect(code).toMatch(/^[0-9]{6}$/);
    const minutes = (new Date(expires_at).getTime() - before) / 60_000;
    expect(minutes).toBeGreaterThan(9.9);
    expect(minutes).toBeLessThanOrEqual(10.1);
  });

  it("a manager, someone from another shop and a visitor get none", async () => {
    for (const user of [manager, outsider, null]) {
      const res = await asUser(user, "POST", "rpc/create_telegram_link_code", {
        p_shop_id: shopId,
      });
      expect(res.status, JSON.stringify(res.body)).not.toBe(200);
    }
  });

  it("only the hash is stored, and nobody can read it", async () => {
    const { code } = await newCode();
    const stored = rowsOf(
      await asAdmin(
        "GET",
        `telegram_link_codes?shop_id=eq.${shopId}&select=code_hash`,
      ),
    );
    expect(JSON.stringify(stored)).not.toContain(code);
    const asOwner = await asUser(
      owner,
      "GET",
      `telegram_link_codes?shop_id=eq.${shopId}&select=code_hash`,
    );
    expect(asOwner.status).not.toBe(200);
  });

  it("a new code makes the one before it useless", async () => {
    const first = await newCode();
    await newCode();
    expect((await link(first.code, newTelegramId())).status).toBe("invalid");
  });
});

describe("/link <code>", () => {
  it("links the chat to the shop and uses the code up", async () => {
    const telegramId = newTelegramId();
    const { code } = await newCode();
    expect(await link(code, telegramId)).toEqual({
      status: "linked",
      shop_name: shopName,
    });
    expect(await linkFor(telegramId)).toEqual([
      { shop_id: shopId, user_id: owner.id, shop_name: shopName },
    ]);
    // Somebody else with the same digits gets nothing.
    expect((await link(code, newTelegramId())).status).toBe("invalid");
  });

  it("the same message again (Telegram resends) still says linked", async () => {
    const telegramId = newTelegramId();
    const { code } = await newCode();
    await link(code, telegramId);
    expect(await link(code, telegramId)).toEqual({
      status: "linked",
      shop_name: shopName,
    });
  });

  it("an expired code does nothing", async () => {
    const { code } = await newCode();
    await asAdmin(
      "PATCH",
      `telegram_link_codes?shop_id=eq.${shopId}&used_at=is.null`,
      { expires_at: new Date(Date.now() - 1000).toISOString() },
    );
    expect((await link(code, newTelegramId())).status).toBe("invalid");
  });

  it("a new link from another phone ends the old one", async () => {
    const oldPhone = newTelegramId();
    const newPhone = newTelegramId();
    await link((await newCode()).code, oldPhone);
    await link((await newCode()).code, newPhone);
    expect(await linkFor(oldPhone)).toEqual([]);
    expect(await linkFor(newPhone)).toHaveLength(1);
  });

  it("an owner who becomes a manager no longer speaks for the shop", async () => {
    const telegramId = newTelegramId();
    await link((await newCode()).code, telegramId);
    const setRole = async (user: TestUser, role: string) => {
      const res = await asAdmin(
        "PATCH",
        `shop_members?shop_id=eq.${shopId}&user_id=eq.${user.id}`,
        { role },
      );
      expect(rowsOf(res), JSON.stringify(res.body)).toHaveLength(1);
    };
    // A shop keeps at least one owner, so the manager becomes one first.
    await setRole(manager, "owner");
    await setRole(owner, "manager");
    expect(await linkFor(telegramId)).toEqual([]);
    await setRole(owner, "owner");
    await setRole(manager, "manager");
  });
});

describe("5 wrong codes", () => {
  it("a successful link in between doesn't wipe the wrong tries (review #206)", async () => {
    // Anyone can own a shop: without this, 4 guesses + linking your own code,
    // again and again, would never be blocked.
    const chat = newTelegramId();
    for (let i = 0; i < 4; i++)
      expect((await link("000000", chat)).status).toBe("invalid");
    expect((await link((await newCode()).code, chat)).status).toBe("linked");
    expect((await link("000000", chat)).status).toBe("blocked");
  });

  it("the tries count again from zero an hour after the first one", async () => {
    const chat = newTelegramId();
    for (let i = 0; i < 4; i++) await link("000000", chat);
    await asAdmin("PATCH", `telegram_link_guard?chat_id=eq.${chat}`, {
      window_started_at: new Date(Date.now() - 3_601_000).toISOString(),
    });
    expect((await link("000000", chat)).status).toBe("invalid");
  });

  it("block the chat for 1 hour, even for the right code", async () => {
    const chat = newTelegramId();
    const results = [];
    for (let i = 0; i < 5; i++)
      results.push((await link("000000", chat)).status);
    expect(results).toEqual([
      "invalid",
      "invalid",
      "invalid",
      "invalid",
      "blocked",
    ]);

    const { code } = await newCode();
    expect((await link(code, chat)).status).toBe("blocked");
    const guard = rowsOf(
      await asAdmin("GET", `telegram_link_guard?chat_id=eq.${chat}`),
    );
    const hours =
      (new Date(guard[0].blocked_until as string).getTime() - Date.now()) /
      3_600_000;
    expect(hours).toBeGreaterThan(0.95);
    expect(hours).toBeLessThanOrEqual(1);

    // An hour later the same chat may try again.
    await asAdmin("PATCH", `telegram_link_guard?chat_id=eq.${chat}`, {
      blocked_until: new Date(Date.now() - 1000).toISOString(),
    });
    expect((await link(code, chat)).status).toBe("linked");
  });

  it("text that isn't 6 digits counts as wrong too", async () => {
    const chat = newTelegramId();
    expect((await link("abc", chat)).status).toBe("invalid");
    const guard = rowsOf(
      await asAdmin("GET", `telegram_link_guard?chat_id=eq.${chat}`),
    );
    expect(guard[0].failures).toBe(1);
  });
});

describe("unlink", () => {
  it("also makes a code that wasn't used yet useless", async () => {
    const { code } = await newCode();
    await unlink();
    expect((await link(code, newTelegramId())).status).toBe("invalid");
  });

  it("a code made by an owner who was then demoted does nothing", async () => {
    const { code } = await newCode();
    await asAdmin(
      "PATCH",
      `shop_members?shop_id=eq.${shopId}&user_id=eq.${manager.id}`,
      { role: "owner" },
    );
    await asAdmin(
      "PATCH",
      `shop_members?shop_id=eq.${shopId}&user_id=eq.${owner.id}`,
      { role: "manager" },
    );
    const result = await link(code, newTelegramId());
    await asAdmin(
      "PATCH",
      `shop_members?shop_id=eq.${shopId}&user_id=eq.${owner.id}`,
      { role: "owner" },
    );
    await asAdmin(
      "PATCH",
      `shop_members?shop_id=eq.${shopId}&user_id=eq.${manager.id}`,
      { role: "manager" },
    );
    expect(result.status).toBe("invalid");
  });

  it("the owner ends the link; the bot no longer finds the shop", async () => {
    const telegramId = newTelegramId();
    await link((await newCode()).code, telegramId);
    const res = await unlink();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toBe(true);
    expect(await linkFor(telegramId)).toEqual([]);
    expect((await unlink()).body).toBe(false);
  });

  it("the owner reads their own link (Settings), nobody else does", async () => {
    await link((await newCode()).code, newTelegramId());
    const path = `telegram_links?shop_id=eq.${shopId}&revoked_at=is.null&select=telegram_username,linked_at`;
    expect(rowsOf(await asUser(owner, "GET", path))).toEqual([
      expect.objectContaining({ telegram_username: "omar_shop" }),
    ]);
    expect(rowsOf(await asUser(manager, "GET", path))).toEqual([]);
    expect(rowsOf(await asUser(outsider, "GET", path))).toEqual([]);
    // The Telegram ids stay hidden even from the owner.
    expect(
      (
        await asUser(
          owner,
          "GET",
          `telegram_links?shop_id=eq.${shopId}&select=chat_id`,
        )
      ).status,
    ).not.toBe(200);
  });

  it("a manager can't unlink the owner", async () => {
    const res = await asUser(manager, "POST", "rpc/unlink_telegram", {
      p_shop_id: shopId,
    });
    expect(res.status).not.toBe(200);
  });
});

describe("the bot's functions are for the secret key only", () => {
  it("a logged-in user or a visitor can't try codes or look up links", async () => {
    for (const user of [owner, null]) {
      for (const [fn, body] of [
        [
          "link_telegram_chat",
          {
            p_code: "123456",
            p_telegram_user_id: 1,
            p_chat_id: 1,
            p_username: null,
          },
        ],
        ["telegram_link_for", { p_telegram_user_id: 1 }],
      ] as const) {
        const res = await asUser(user, "POST", `rpc/${fn}`, body);
        expect(res.status, `${fn} ${JSON.stringify(res.body)}`).not.toBe(200);
      }
    }
  });
});
