import { after } from "next/server";

import { anthropicClient, createAsk } from "@/lib/ai/answer";
import { supabaseToolDb } from "@/lib/ai/tools";
import { createAssistant } from "@/lib/messaging/assistant";
import { TelegramAdapter } from "@/lib/messaging/telegram-adapter";
import { handleWebhook } from "@/lib/messaging/webhook";
import {
  SupabaseTelegramLinks,
  secretKeyClient,
} from "@/lib/telegram/telegram-links";

// POST /api/telegram/webhook (T-AI-1): Telegram sends every bot message here
// (registered with scripts/telegram-webhook.mjs). Not behind the login
// (src/proxy.ts): the secret header proves it's Telegram, and nothing touches
// the database before that check. T-AI-2: linking a chat uses the secret key
// (CLAUDE.md rule 3 allow list), only through the link functions. T-AI-4:
// a linked owner's question goes to Claude with the read-only tools (T-AI-3).
// Telegram gets its 200 at once; the answer is sent after (after()), so a
// slow model never makes Telegram send the message again.

// Room for the answer after the 200: src/lib/ai/answer.ts gives all its
// Claude calls one 45 s deadline, leaving time to send "try again". A normal
// answer takes a few seconds.
export const maxDuration = 60;

export async function POST(request: Request) {
  const telegram = new TelegramAdapter({
    botToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  });
  const database = secretKeyClient();
  const assistant = createAssistant(
    new SupabaseTelegramLinks(database),
    createAsk({ claude: anthropicClient(), db: supabaseToolDb(database) }),
  );
  return handleWebhook(telegram, request, assistant, (task) => after(task));
}
