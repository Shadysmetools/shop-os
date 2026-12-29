import { expect, test } from "@playwright/test";

import { asAdmin, rowsOf } from "../src/test/local-supabase";
import { addCashier, logIn, newShop } from "./shop-fixtures";

// T-AI-2: Settings → Telegram. The owner gets a 6-digit code, sends it to
// the bot (here: the same database call the webhook makes), sees the link,
// and unlinks it. Needs local Supabase.

const telegramId = () =>
  8_000_000_000 + Math.floor(Math.random() * 1_000_000_000);

test("the owner links Telegram with a code and unlinks it", async ({
  page,
}) => {
  const shop = await newShop([]);
  await logIn(page, shop.owner.email!);

  await page.goto("/app/settings");
  await page.getByRole("link", { name: "Telegram" }).click();
  await expect(page).toHaveURL(/\/app\/settings\/telegram$/);
  await expect(page.getByText("Not linked")).toBeVisible();

  await page.getByRole("button", { name: "Link Telegram" }).click();
  const code = (await page.getByTestId("telegram-code").textContent())!.trim();
  expect(code).toMatch(/^[0-9]{6}$/);
  await expect(page.getByText("valid for 10 minutes")).toBeVisible();
  await expect(page.getByText(`/link ${code}`)).toBeVisible();

  // What the bot does when the owner sends "/link <code>".
  const id = telegramId();
  const linked = rowsOf(
    await asAdmin("POST", "rpc/link_telegram_chat", {
      p_code: code,
      p_telegram_user_id: id,
      p_chat_id: id,
      p_username: "ahmed_salem",
    }),
  );
  expect(linked[0].status).toBe("linked");

  await page.reload();
  await expect(page.getByText("Linked as @ahmed_salem")).toBeVisible();

  await page.getByRole("button", { name: "Unlink" }).click();
  await page.getByRole("button", { name: "Yes, unlink" }).click();
  await expect(page.getByText("Not linked")).toBeVisible();
  expect(
    rowsOf(
      await asAdmin("POST", "rpc/telegram_link_for", {
        p_telegram_user_id: id,
      }),
    ),
  ).toEqual([]);
});

test("linked while the page is open: the next click shows it; after Unlink no old code is left", async ({
  page,
}) => {
  const shop = await newShop([]);
  await logIn(page, shop.owner.email!);
  await page.goto("/app/settings/telegram");
  await page.getByRole("button", { name: "Link Telegram" }).click();
  const code = (await page.getByTestId("telegram-code").textContent())!.trim();

  // The owner links on the phone, then taps "New code" here without reloading.
  const id = telegramId();
  await asAdmin("POST", "rpc/link_telegram_chat", {
    p_code: code,
    p_telegram_user_id: id,
    p_chat_id: id,
    p_username: "ahmed_salem",
  });
  await page.getByRole("button", { name: "New code" }).click();
  await expect(page.getByText("Linked as @ahmed_salem")).toBeVisible();

  await page.getByRole("button", { name: "Unlink" }).click();
  await page.getByRole("button", { name: "Yes, unlink" }).click();
  await expect(page.getByText("Not linked")).toBeVisible();
  await expect(page.getByTestId("telegram-code")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Link Telegram" }),
  ).toBeVisible();
});

test("a cashier can't open Settings → Telegram", async ({ page }) => {
  const shop = await newShop([]);
  const cashier = await addCashier(shop);
  await logIn(page, cashier.email!);
  await page.goto("/app/settings/telegram");
  await expect(
    page.getByRole("heading", { name: "Not allowed" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Link Telegram" })).toHaveCount(
    0,
  );
});
