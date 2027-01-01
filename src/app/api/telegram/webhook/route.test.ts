import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

// Next's after() only works inside a real request: here it keeps the work,
// and the test runs it once the response is back (T-AI-4).
const later: (() => Promise<void>)[] = [];
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => {
    later.push(task);
  },
}));
const runLater = async () => {
  while (later.length) await later.shift()!();
};

// T-AI-1: the webhook as Telegram calls it. Env vars and Telegram's API are
// stand-ins here; e2e/telegram-webhook-smoke.spec.ts checks the 401s on the
// running app (and on staging after every deploy).

const secret = "route-test-secret";
const update = {
  update_id: 5,
  message: {
    from: { id: 42, is_bot: false },
    chat: { id: 4242, type: "private" },
    text: "hi",
  },
};
const post = (headers: Record<string, string> = {}) =>
  new Request("https://shop.test/api/telegram/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(update),
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/telegram/webhook", () => {
  // The database part is in telegram-links.db.test.ts; here the secret key
  // is missing, so the answer is "try again" (and the route doesn't crash).
  it("Telegram's update with the secret: an answer goes to the chat", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:token");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", secret);
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);

    const response = await POST(
      post({ "x-telegram-bot-api-secret-token": secret }),
    );

    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled(); // the answer comes after the 200
    await runLater();
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      chat_id: "4242",
      text: "مش قادر أرد دلوقتي، جرب تاني بعد دقيقة.",
    });
  });

  it("without the secret: 401 and nothing sent", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:token");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", secret);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    expect((await POST(post())).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("no secret set on the server: 401, even for an empty header", async () => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "");
    expect(
      (await POST(post({ "x-telegram-bot-api-secret-token": "" }))).status,
    ).toBe(401);
  });
});
