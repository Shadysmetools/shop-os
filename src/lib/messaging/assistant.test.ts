import { describe, expect, it, vi } from "vitest";

import { createAssistant } from "./assistant";
import type { IncomingMessage } from "./messaging-channel";
import type { Ask, AskResult } from "@/lib/ai/answer";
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

const fakeAsk = (
  result: AskResult = { kind: "answer", text: "4,350.00 EGP" },
) => vi.fn<Ask>().mockResolvedValue(result);
const noAsk = fakeAsk();

describe("/link <code>", () => {
  it("links with the code, the sender and the chat, and names the shop", async () => {
    const links = fakeLinks({ status: "linked", shopName: "Ahmed Mobile" });
    const answer = await createAssistant(
      links,
      noAsk,
    )(message("/link 482913", "en"));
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
      await createAssistant(links, noAsk)(message(text));
      expect(links.link).toHaveBeenCalledWith(
        expect.objectContaining({ code: "482913" }),
      );
    }
  });

  it("a code typed in Arabic or Persian digits is the same code (review #206)", async () => {
    for (const text of ["/link ٤٨٢٩١٣", "/link ۴۸۲۹۱۳"]) {
      const links = fakeLinks({ status: "linked", shopName: "Ahmed Mobile" });
      await createAssistant(links, noAsk)(message(text));
      expect(links.link).toHaveBeenCalledWith(
        expect.objectContaining({ code: "482913" }),
      );
    }
  });

  it("a wrong code and a blocked chat get their own answer, with no shop data", async () => {
    const wrong = await createAssistant(
      fakeLinks({ status: "invalid" }),
      noAsk,
    )(message("/link 000000", "en"));
    const blocked = await createAssistant(
      fakeLinks({ status: "blocked" }),
      noAsk,
    )(message("/link 000000", "en"));
    expect(wrong).toMatch(/wrong or has expired/);
    expect(blocked).toMatch(/hour/);
  });

  it("/link or /start without a code explains how to link, nothing is tried", async () => {
    for (const text of ["/link", "/start"]) {
      const links = fakeLinks();
      const answer = await createAssistant(links, noAsk)(message(text, "en"));
      expect(links.link).not.toHaveBeenCalled();
      expect(answer).toMatch(/Settings/);
    }
  });
});

describe("any other message", () => {
  it("an unlinked chat is told how to link, and no shop is read", async () => {
    const links = fakeLinks();
    const answer = await createAssistant(
      links,
      noAsk,
    )(message("how much did I sell today?", "en"));
    expect(links.findLink).toHaveBeenCalledWith("42");
    expect(answer).toMatch(/link your shop first/i);
    expect(answer).toMatch(/\/link/);
  });
});

describe("a linked chat asks (T-AI-4)", () => {
  const linked = () => fakeLinks(undefined, { shopName: "Ahmed Mobile" });

  it("the question goes to Claude with the verified sender and the linked shop", async () => {
    const ask = fakeAsk();
    const answer = await createAssistant(
      linked(),
      ask,
    )(message("إيه اللي اتباع النهارده؟"));
    expect(ask).toHaveBeenCalledWith({
      text: "إيه اللي اتباع النهارده؟",
      telegramUserId: "42",
      shopId: "s1",
    });
    expect(answer).toBe("4,350.00 EGP");
  });

  it("passes the Telegram app's language as a hint", async () => {
    const ask = fakeAsk();
    await createAssistant(linked(), ask)(message("what sold today?", "en"));
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ languageCode: "en" }),
    );
  });

  it("an unlinked chat or a /link command never reaches Claude", async () => {
    const ask = fakeAsk();
    await createAssistant(fakeLinks(), ask)(message("what sold today?"));
    await createAssistant(linked(), ask)(message("/link 482913"));
    expect(ask).not.toHaveBeenCalled();
  });

  it("not linked any more, a refusal, a failure: their own answers", async () => {
    const answerFor = (result: AskResult) =>
      createAssistant(linked(), fakeAsk(result))(message("?", "en"));
    expect(await answerFor({ kind: "not_linked" })).toMatch(
      /link your shop first/i,
    );
    expect(await answerFor({ kind: "cant_help" })).toMatch(
      /only answer questions about your shop/i,
    );
    expect(await answerFor({ kind: "failed" })).toMatch(/try again/i);
    expect(await answerFor({ kind: "too_long" })).toMatch(/shorter/i);
  });
});

describe("language", () => {
  it("Arabic unless the person's Telegram is in English", async () => {
    const links = fakeLinks();
    expect(await createAssistant(links, noAsk)(message("hi"))).toMatch(
      /[\u0600-\u06FF]/,
    );
    expect(await createAssistant(links, noAsk)(message("hi", "ar"))).toMatch(
      /[\u0600-\u06FF]/,
    );
    expect(
      await createAssistant(links, noAsk)(message("hi", "en-GB")),
    ).not.toMatch(/[\u0600-\u06FF]/);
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
      expect(await createAssistant(links, noAsk)(message(text, "en"))).toMatch(
        /try again/i,
      );
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret question");
    expect(JSON.stringify(log.mock.calls)).not.toContain("482913");
    log.mockRestore();
  });
});
