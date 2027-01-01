import { describe, expect, it, vi } from "vitest";

import type {
  IncomingMessage,
  MessagingChannel,
  Received,
} from "./messaging-channel";
import { handleWebhook } from "./webhook";

// T-AI-1: the webhook only knows MessagingChannel, so a WhatsApp adapter
// later plugs in without changing this code or the assistant's.

const message: IncomingMessage = {
  channel: "telegram",
  id: "1001",
  chatId: "4242",
  senderId: "42",
  text: "hi",
};

function fakeChannel(
  received: Received,
  send = vi.fn().mockResolvedValue(undefined),
) {
  const channel: MessagingChannel = {
    receive: vi.fn().mockResolvedValue(received),
    send,
  };
  return { channel, send };
}

const request = new Request("https://shop.test/api/x", { method: "POST" });

describe("handleWebhook", () => {
  it("a message: the assistant's answer goes back to the same chat; 200", async () => {
    const { channel, send } = fakeChannel({ kind: "message", message });
    const assistant = vi.fn().mockResolvedValue("Hello");
    const response = await handleWebhook(channel, request, assistant);
    expect(response.status).toBe(200);
    expect(assistant).toHaveBeenCalledWith(message);
    expect(send).toHaveBeenCalledWith("4242", "Hello");
  });

  it("a slow answer: 200 first, the answer is sent after (Telegram's timeout, T-AI-4)", async () => {
    const { channel, send } = fakeChannel({ kind: "message", message });
    let finish: (text: string) => void = () => {};
    const assistant = vi.fn(
      () => new Promise<string>((done) => (finish = done)),
    );
    const tasks: (() => Promise<void>)[] = [];
    const response = await handleWebhook(
      channel,
      request,
      assistant,
      (task) => {
        tasks.push(task);
      },
    );
    expect(response.status).toBe(200);
    expect(send).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(1);
    const running = tasks[0]();
    finish("4,350.00 EGP");
    await running;
    expect(send).toHaveBeenCalledWith("4242", "4,350.00 EGP");
  });

  it("unauthorized: 401, no assistant, nothing sent", async () => {
    const { channel, send } = fakeChannel({ kind: "unauthorized" });
    const assistant = vi.fn();
    const response = await handleWebhook(channel, request, assistant);
    expect(response.status).toBe(401);
    expect(assistant).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("ignored (not a text message): 200, nothing sent", async () => {
    const { channel, send } = fakeChannel({ kind: "ignored" });
    const response = await handleWebhook(channel, request, vi.fn());
    expect(response.status).toBe(200);
    expect(send).not.toHaveBeenCalled();
  });

  it("sending fails: still 200 (or Telegram sends the same update again and again), and a log without the text", async () => {
    const { channel } = fakeChannel(
      { kind: "message", message: { ...message, text: "secret question" } },
      vi.fn().mockRejectedValue(new Error("Telegram sendMessage failed: 403")),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await handleWebhook(channel, request, async () => "Hello");
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret question");
    log.mockRestore();
  });
});
