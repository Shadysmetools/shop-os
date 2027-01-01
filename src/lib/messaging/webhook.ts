import type { IncomingMessage, MessagingChannel } from "./messaging-channel";

/** Turns a message into the answer. Knows nothing about the channel. */
export type Assistant = (message: IncomingMessage) => Promise<string>;

/**
 * Runs work after the response is sent. The route passes Next's after():
 * Telegram gets its 200 at once and the answer follows (T-AI-4, a Claude
 * answer can take longer than Telegram waits). Tests run it now.
 */
export type Later = (task: () => Promise<void>) => void | Promise<void>;

const now: Later = (task) => task();

/**
 * T-AI-1: one webhook request, for any channel. 401 when it isn't from the
 * channel. Otherwise 200, also when the answer can't be sent: the channel
 * would send the same update again and again (Telegram retries until 200).
 */
export async function handleWebhook(
  channel: MessagingChannel,
  request: Request,
  assistant: Assistant,
  later: Later = now,
): Promise<Response> {
  const received = await channel.receive(request);
  if (received.kind === "unauthorized")
    return new Response("Unauthorized", { status: 401 });
  if (received.kind === "message") {
    const { message } = received;
    await later(async () => {
      try {
        await channel.send(message.chatId, await assistant(message));
      } catch (error) {
        // Never the message text: it's the owner's question (ADR 0003).
        console.error("Webhook answer failed", {
          channel: message.channel,
          id: message.id,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    });
  }
  return new Response("OK", { status: 200 });
}
