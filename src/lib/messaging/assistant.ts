import { createTranslator } from "next-intl";

import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import type { Ask } from "@/lib/ai/answer";
import { toWesternDigits } from "@/lib/digits";
import type { TelegramLinks } from "@/lib/telegram/telegram-links";

import type { IncomingMessage } from "./messaging-channel";
import type { Assistant } from "./webhook";

// T-AI-2: what the bot answers.
// - `/link 123456` (or `/start 123456`, what the bot link sends) links this
//   chat to the shop whose owner made the code.
// - Anything else from a chat that isn't linked: how to link, and no data.
// - A linked chat: anything else is a question for Claude (T-AI-4,
//   src/lib/ai/answer.ts), with the sender Telegram verified.
// Arabic unless the person's Telegram app is in English (PRD 07).

// Persian keyboards type ۰-۹ (toWesternDigits does Arabic ٠-٩).
const persianToWestern = (text: string) =>
  text.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

const COMMAND = /^\/(link|start)(?:@\w+)?(?:\s+(\S+))?$/i;

function translatorFor(message: IncomingMessage) {
  const locale = message.languageCode?.toLowerCase().startsWith("en")
    ? "en"
    : "ar";
  return createTranslator({
    locale,
    messages: locale === "en" ? en : ar,
    namespace: "Telegram",
  });
}

export function createAssistant(links: TelegramLinks, ask: Ask): Assistant {
  return async (message) => {
    const t = translatorFor(message);
    const command = COMMAND.exec(message.text.trim());
    try {
      if (command) {
        // An Egyptian keyboard types ٤٨٢٩١٣: the same code.
        const code =
          command[2] && persianToWestern(toWesternDigits(command[2]));
        if (!code) return t("howToLink");
        const result = await links.link({
          code,
          telegramUserId: message.senderId,
          chatId: message.chatId,
          username: message.senderUsername,
        });
        if (result.status === "linked")
          return t("linked", { shop: result.shopName });
        return t(result.status === "blocked" ? "blocked" : "wrongCode");
      }
      const link = await links.findLink(message.senderId);
      if (!link) return t("notLinked");
      const result = await ask({
        text: message.text,
        telegramUserId: message.senderId,
        shopId: link.shopId,
        ...(message.languageCode ? { languageCode: message.languageCode } : {}),
      });
      if (result.kind === "answer") return result.text;
      if (result.kind === "not_linked") return t("notLinked");
      if (result.kind === "too_long") return t("tooLong");
      return t(result.kind === "cant_help" ? "cantHelp" : "tryLater");
    } catch (error) {
      // Never the text: it may be a code or the owner's question.
      console.error("Telegram assistant failed", {
        id: message.id,
        error: error instanceof Error ? error.message : "unknown",
      });
      return t("tryLater");
    }
  };
}
