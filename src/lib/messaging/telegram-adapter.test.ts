import { describe, expect, it, vi } from "vitest";

import { TelegramAdapter } from "./telegram-adapter";

// T-AI-1: Telegram behind our MessagingChannel. Telegram sends the secret we
// gave setWebhook in the X-Telegram-Bot-Api-Secret-Token header.

const secret = "a-webhook-secret_123";
const botToken = "123456:test-bot-token";

const update = (over: Record<string, unknown> = {}) => ({
  update_id: 1001,
  message: {
    message_id: 7,
    from: {
      id: 42,
      is_bot: false,
      first_name: "Ahmed",
      username: "ahmed_mobile",
      language_code: "ar",
    },
    chat: { id: 4242, type: "private" },
    date: 1798500000,
    text: "إيه أكتر حاجة اتباعت النهارده؟",
  },
  ...over,
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://shop.test/api/telegram/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const withSecret = (body: unknown) =>
  post(body, { "x-telegram-bot-api-secret-token": secret });

const adapter = (fetch = vi.fn()) =>
  new TelegramAdapter({ botToken, webhookSecret: secret, fetch });

describe("receive", () => {
  it("a text message with the right secret: who sent it, where, what", async () => {
    expect(await adapter().receive(withSecret(update()))).toEqual({
      kind: "message",
      message: {
        channel: "telegram",
        id: "1001",
        chatId: "4242",
        senderId: "42",
        senderUsername: "ahmed_mobile",
        text: "إيه أكتر حاجة اتباعت النهارده؟",
        languageCode: "ar",
      },
    });
  });

  it("no secret, a wrong one or one that only starts the same: unauthorized", async () => {
    for (const request of [
      post(update()),
      post(update(), { "x-telegram-bot-api-secret-token": "wrong" }),
      post(update(), { "x-telegram-bot-api-secret-token": `${secret}x` }),
      post(update(), {
        "x-telegram-bot-api-secret-token": secret.slice(0, -1),
      }),
    ])
      expect(await adapter().receive(request)).toEqual({
        kind: "unauthorized",
      });
  });

  it("no secret set on our side: every request is unauthorized", async () => {
    const open = new TelegramAdapter({
      botToken,
      webhookSecret: "",
      fetch: vi.fn(),
    });
    expect(
      await open.receive(
        post(update(), { "x-telegram-bot-api-secret-token": "" }),
      ),
    ).toEqual({
      kind: "unauthorized",
    });
  });

  it("anything that isn't a text message is ignored (an edit, a photo, a bot, bad JSON)", async () => {
    const photo = update();
    delete (photo.message as Record<string, unknown>).text;
    for (const body of [
      { update_id: 1, edited_message: update().message },
      photo,
      update({
        message: { ...update().message, from: { id: 9, is_bot: true } },
      }),
      "{not json",
      // T-AI-2: groups and channels never get an answer (shop data would
      // reach everyone in them), only a private chat with the bot.
      update({
        message: { ...update().message, chat: { id: -100, type: "group" } },
      }),
      update({
        message: {
          ...update().message,
          chat: { id: -100, type: "supergroup" },
        },
      }),
      update({ message: { ...update().message, chat: { id: 4242 } } }),
      "null",
      "[]",
      { update_id: 3, message: { ...update().message, text: 5 } },
      { update_id: 4, message: { ...update().message, chat: undefined } },
      { update_id: 5, message: { ...update().message, from: undefined } },
      { message: update().message },
      { update_id: 2, message: { ...update().message, text: "   " } },
    ])
      expect(await adapter().receive(withSecret(body))).toEqual({
        kind: "ignored",
      });
  });
});

describe("send", () => {
  it("calls sendMessage with the chat and the text", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    await adapter(fetch).send("4242", "Hello");
    expect(fetch).toHaveBeenCalledWith(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: "4242", text: "Hello" }),
      }),
    );
  });

  it("gives up after a while if Telegram doesn't answer (it would resend the update)", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    await adapter(fetch).send("4242", "Hello");
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("Telegram says no: an error that never contains the bot token", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { ok: false, description: "Forbidden: bot was blocked" },
          { status: 403 },
        ),
      );
    const error = await adapter(fetch)
      .send("4242", "Hello")
      .catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("403");
    expect((error as Error).message).not.toContain(botToken);
  });
});
