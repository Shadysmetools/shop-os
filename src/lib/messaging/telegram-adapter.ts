import { timingSafeEqual } from "node:crypto";

import type { MessagingChannel, Received } from "./messaging-channel";

// T-AI-1: Telegram behind MessagingChannel. We give Telegram a secret with
// setWebhook (scripts/telegram-webhook.mjs); it sends it back in the
// X-Telegram-Bot-Api-Secret-Token header on every update, so a request
// without it is not from Telegram. The bot token lets anyone send as the bot:
// server env only, and never in an error or a log.

type Fetch = typeof globalThis.fetch;

const SEND_TIMEOUT_MS = 10_000;

// Only what we read of a Telegram Update.
type TelegramUpdate = {
  update_id?: number;
  message?: {
    from?: {
      id?: number;
      is_bot?: boolean;
      username?: string;
      language_code?: string;
    };
    chat?: { id?: number; type?: string };
    text?: string;
  };
};

/** Same length and same bytes, in a time that doesn't tell how much matched. */
function sameSecret(given: string | null, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class TelegramAdapter implements MessagingChannel {
  private readonly botToken: string;
  private readonly webhookSecret: string;
  private readonly fetch: Fetch;

  constructor(options: {
    botToken: string;
    webhookSecret: string;
    fetch?: Fetch;
  }) {
    this.botToken = options.botToken;
    this.webhookSecret = options.webhookSecret;
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  async receive(request: Request): Promise<Received> {
    const secret = request.headers.get("x-telegram-bot-api-secret-token");
    if (!sameSecret(secret, this.webhookSecret))
      return { kind: "unauthorized" };

    let update: TelegramUpdate;
    try {
      update = (await request.json()) as TelegramUpdate;
    } catch {
      return { kind: "ignored" };
    }
    // Only a secret holder gets here, but a strange body must still never
    // throw: a 500 makes Telegram send it again and again.
    if (typeof update !== "object" || update === null)
      return { kind: "ignored" };
    const message = update.message;
    const text = typeof message?.text === "string" ? message.text.trim() : "";
    const from = message?.from;
    const chatId = message?.chat?.id;
    if (
      update.update_id === undefined ||
      !text ||
      !from?.id ||
      from.is_bot ||
      chatId === undefined ||
      // T-AI-2: only a private chat with the bot. In a group, a linked
      // owner's answers would reach everyone in it.
      message?.chat?.type !== "private"
    )
      return { kind: "ignored" };

    return {
      kind: "message",
      message: {
        channel: "telegram",
        id: String(update.update_id),
        chatId: String(chatId),
        senderId: String(from.id),
        ...(typeof from.username === "string" && from.username
          ? { senderUsername: from.username }
          : {}),
        text,
        ...(from.language_code ? { languageCode: from.language_code } : {}),
      },
    };
  }

  async send(chatId: string, text: string): Promise<void> {
    const response = await this.fetch(
      `https://api.telegram.org/bot${this.botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
        // Telegram resends an update we don't answer in time; don't hang on it.
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      },
    );
    if (!response.ok)
      // The status only: the URL holds the bot token.
      throw new Error(`Telegram sendMessage failed: ${response.status}`);
  }
}
