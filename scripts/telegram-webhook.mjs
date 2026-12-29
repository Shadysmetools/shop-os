#!/usr/bin/env node
// T-AI-1: tell Telegram where to send the bot's messages, with our secret.
//
//   node --env-file=.env.telegram scripts/telegram-webhook.mjs set https://shop-os-staging.vercel.app
//   node --env-file=.env.telegram scripts/telegram-webhook.mjs info
//
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET from the environment
// (the same values as in Vercel for that site; one bot per environment).
// Never prints the token. README "Telegram bot" has the whole setup.

const [command, site] = process.argv.slice(2);
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!token) fail("TELEGRAM_BOT_TOKEN is not set.");

async function call(method, body) {
  const response = await fetch(
    `https://api.telegram.org/bot${token}/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    },
  );
  const answer = await response.json().catch(() => ({}));
  if (!answer.ok)
    fail(
      `Telegram ${method} failed: ${response.status} ${answer.description ?? ""}`,
    );
  return answer.result;
}

if (command === "set") {
  if (!site?.startsWith("https://"))
    fail("Give the site, like https://shop-os-staging.vercel.app");
  // Telegram allows 1-256 characters: A-Z, a-z, 0-9, _ and -.
  if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret))
    fail("TELEGRAM_WEBHOOK_SECRET must be 32+ characters of A-Z a-z 0-9 _ -.");
  const url = `${site.replace(/\/$/, "")}/api/telegram/webhook`;
  await call("setWebhook", {
    url,
    secret_token: secret,
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });
  console.log(`Webhook set: ${url}`);
} else if (command === "info") {
  const info = await call("getWebhookInfo");
  const bot = await call("getMe");
  console.log({
    bot: `@${bot.username}`,
    url: info.url || "(none)",
    pending: info.pending_update_count,
    lastError: info.last_error_message ?? "(none)",
  });
} else {
  fail("Use: set <https://site> | info");
}
