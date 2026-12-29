import type { IncomingMessage, MessagingChannel } from "./messaging-channel";

/** Turns a message into the answer. Knows nothing about the channel. */
export type Assistant = (message: IncomingMessage) => Promise<string>;

/**
 * T-AI-1: one webhook request, for any channel. 401 when it isn't from the
 * channel. Otherwise 200, also when the answer can't be sent: the channel
 * would send the same update again and again (Telegram retries until 200).
 */
export async function handleWebhook(
  channel: MessagingChannel,
  request: Request,
  assistant: Assistant,
): Promise<Response> {
  const received = await channel.receive(request);
  if (received.kind === "unauthorized")
    return new Response("Unauthorized", { status: 401 });
  if (received.kind === "message") {
    const { message } = received;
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
  }
  return new Response("OK", { status: 200 });
}
