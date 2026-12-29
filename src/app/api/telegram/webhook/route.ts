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
// (CLAUDE.md rule 3 allow list), only through the link functions.
export async function POST(request: Request) {
  const telegram = new TelegramAdapter({
    botToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  });
  const assistant = createAssistant(
    new SupabaseTelegramLinks(secretKeyClient()),
  );
  return handleWebhook(telegram, request, assistant);
}
