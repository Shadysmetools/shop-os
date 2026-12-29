import { describe, expect, it } from "vitest";

import { assistant } from "./assistant";

describe("assistant (T-AI-1: the first step)", () => {
  it("says Hello to any message", async () => {
    expect(
      await assistant({
        channel: "telegram",
        id: "1",
        chatId: "1",
        senderId: "1",
        text: "hi",
      }),
    ).toBe("Hello");
  });
});
