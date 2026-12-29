// T-AI-1 (Adapter, ADR 0004): the assistant talks to a MessagingChannel,
// never to Telegram itself. TelegramAdapter translates to Telegram's Bot API;
// a WhatsApp adapter later is one more class, and the assistant, the webhook
// code and the tools don't change.

/** A message someone sent us, the same for every channel. */
export type IncomingMessage = {
  channel: "telegram";
  /** The channel's id for this delivery (Telegram: update_id), to spot a resend. */
  id: string;
  /** Where to answer. */
  chatId: string;
  /** Who wrote it (Telegram: the user id), to find their shop (T-AI-2). */
  senderId: string;
  /** Their @name without the @, if they have one (shown in Settings). */
  senderUsername?: string;
  text: string;
  /** The sender's app language, if the channel tells us ("ar", "en"). */
  languageCode?: string;
};

/** What arrived at the webhook. */
export type Received =
  /** Not from the channel: the secret (or signature) is missing or wrong. */
  | { kind: "unauthorized" }
  /** From the channel, but nothing to answer (an edit, a photo, a bot). */
  | { kind: "ignored" }
  | { kind: "message"; message: IncomingMessage };

export interface MessagingChannel {
  /** Checks that the request really comes from the channel, and reads it. */
  receive(request: Request): Promise<Received>;
  /** Sends a text to a chat. Throws if the channel refuses. */
  send(chatId: string, text: string): Promise<void>;
}
