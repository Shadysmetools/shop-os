import { expect, test } from "@playwright/test";

// T-AI-1: the Telegram webhook refuses anyone without the secret Telegram
// sends (X-Telegram-Bot-Api-Secret-Token). "smoke" in the file name: the
// "Smoke test staging" workflow runs it on staging after every deploy too.
// The right secret and the "Hello" reply are checked in route.test.ts.

const update = {
  update_id: 1,
  message: { from: { id: 1 }, chat: { id: 1 }, text: "hi" },
};

test("the Telegram webhook answers 401 without the secret", async ({
  request,
}) => {
  const response = await request.post("/api/telegram/webhook", {
    data: update,
  });
  expect(response.status()).toBe(401);
});

test("the Telegram webhook answers 401 with a wrong secret", async ({
  request,
}) => {
  const response = await request.post("/api/telegram/webhook", {
    data: update,
    headers: { "X-Telegram-Bot-Api-Secret-Token": "not-the-secret" },
  });
  expect(response.status()).toBe(401);
});
