import { assistant } from "@/lib/messaging/assistant";
import { TelegramAdapter } from "@/lib/messaging/telegram-adapter";
import { handleWebhook } from "@/lib/messaging/webhook";

// POST /api/telegram/webhook (T-AI-1): Telegram sends every bot message here
// (registered with scripts/telegram-webhook.mjs). Not behind the login
// (src/proxy.ts): the secret header proves it's Telegram. A WhatsApp route
// later is this same file with another adapter.
export async function POST(request: Request) {
  const telegram = new TelegramAdapter({
    botToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  });
  return handleWebhook(telegram, request, assistant);
}
