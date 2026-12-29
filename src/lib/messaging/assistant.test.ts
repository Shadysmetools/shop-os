import { describe, expect, it, vi } from "vitest";

import { createAssistant } from "./assistant";
import type { IncomingMessage } from "./messaging-channel";
import type { LinkResult, TelegramLinks } from "@/lib/telegram/telegram-links";

// T-AI-2: the assistant links a chat with /link <code> and shows nothing
// to a chat that isn't linked.

const message = (text: string, languageCode?: string): IncomingMessage => ({
  channel: "telegram",
  id: "1",
  chatId: "4242",
  senderId: "42",
  senderUsername: "omar_shop",
  text,
  ...(languageCode ? { languageCode } : {}),
});

function fakeLinks(
  result: LinkResult = { status: "invalid" },
  linked: { shopName: string } | null = null,
) {
  const links: TelegramLinks = {
    link: vi.fn().mockResolvedValue(result),
    findLink: vi
      .fn()
      .mockResolvedValue(
        linked
          ? { shopId: "s1", userId: "u1", shopName: linked.shopName }
          : null,
      ),
  };
  return links;
}

describe("/link <code>", () => {
  it("links with the code, the sender and the chat, and names the shop", async () => {
    const links = fakeLinks({ status: "linked", shopName: "Ahmed Mobile" });
    const answer = await createAssistant(links)(message("/link 482913", "en"));
    expect(links.link).toHaveBeenCalledWith({
      code: "482913",
      telegramUserId: "42",
      chatId: "4242",
      username: "omar_shop",
    });
    expect(answer).toContain("Ahmed Mobile");
  });

  it("also /start <code> (the bot link) and /link@bot_name, any spaces", async () => {
    for (const text of [
      "/start 482913",
      "/link@shop_os_bot 482913",
      "  /LINK   482913 ",
    ]) {
      const links = fakeLinks({ status: "linked", shopName: "Ahmed Mobile" });
      await createAssistant(links)(message(text));
      expect(links.link).toHaveBeenCalledWith(
        expect.objectContaining({ code: "482913" }),
      );
    }
  });

  it("a code typed in Arabic or Persian digits is the same code (review #206)", async () => {
    for (const text of ["/link ٤٨٢٩١٣", "/link ۴۸۲۹۱۳"]) {
      const links = fakeLinks({ status: "linked", shopName: "Ahmed Mobile" });
      await createAssistant(links)(message(text));
      expect(links.link).toHaveBeenCalledWith(
        expect.objectContaining({ code: "482913" }),
      );
    }
  });

  it("a wrong code and a blocked chat get their own answer, with no shop data", async () => {
    const wrong = await createAssistant(fakeLinks({ status: "invalid" }))(
      message("/link 000000", "en"),
    );
    const blocked = await createAssistant(fakeLinks({ status: "blocked" }))(
      message("/link 000000", "en"),
    );
    expect(wrong).toMatch(/wrong or has expired/);
    expect(blocked).toMatch(/hour/);
  });

  it("/link or /start without a code explains how to link, nothing is tried", async () => {
    for (const text of ["/link", "/start"]) {
      const links = fakeLinks();
      const answer = await createAssistant(links)(message(text, "en"));
      expect(links.link).not.toHaveBeenCalled();
      expect(answer).toMatch(/Settings/);
    }
  });
});

describe("any other message", () => {
  it("an unlinked chat is told how to link, and no shop is read", async () => {
    const links = fakeLinks();
    const answer = await createAssistant(links)(
      message("how much did I sell today?", "en"),
    );
    expect(links.findLink).toHaveBeenCalledWith("42");
    expect(answer).toMatch(/link your shop first/i);
    expect(answer).toMatch(/\/link/);
  });

  it("a linked chat: the shop's name (answers come in T-AI-4)", async () => {
    const answer = await createAssistant(
      fakeLinks(undefined, { shopName: "Ahmed Mobile" }),
    )(message("hi", "en"));
    expect(answer).toContain("Ahmed Mobile");
  });
});

describe("language", () => {
  it("Arabic unless the person's Telegram is in English", async () => {
    const links = fakeLinks();
    expect(await createAssistant(links)(message("hi"))).toMatch(
      /[\u0600-\u06FF]/,
    );
    expect(await createAssistant(links)(message("hi", "ar"))).toMatch(
      /[\u0600-\u06FF]/,
    );
    expect(await createAssistant(links)(message("hi", "en-GB"))).not.toMatch(
      /[\u0600-\u06FF]/,
    );
  });
});

describe("the database doesn't answer", () => {
  it("says try again in a minute, and logs no message text", async () => {
    const links: TelegramLinks = {
      link: vi.fn().mockRejectedValue(new Error("db down")),
      findLink: vi.fn().mockRejectedValue(new Error("db down")),
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const text of ["/link 482913", "secret question"]) {
      expect(await createAssistant(links)(message(text, "en"))).toMatch(
        /try again/i,
      );
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret question");
    expect(JSON.stringify(log.mock.calls)).not.toContain("482913");
    log.mockRestore();
  });
});
