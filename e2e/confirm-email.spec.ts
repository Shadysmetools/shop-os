import { expect, test } from "@playwright/test";

import { emailLinkToken } from "../src/test/local-supabase";

// T-ACC-10: the link in the sign-up confirmation email
// (supabase/templates/confirmation.html) goes to /auth/confirm, which logs
// the new owner in on this device and opens their shop. The test asks
// Supabase for the same one-time token the email carries. Since T-ACC-12
// the email's main path is the 6-digit code (verify-email.spec.ts); this
// link is the backup. Needs `pnpm db:start`.

test("the confirmation link logs the new owner straight into their shop", async ({
  page,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Confirmed Shop ${id}`;
  const token = await emailLinkToken("signup", `confirm-${id}@example.com`, {
    password: "a-good-password-1",
    data: { shop_name: shopName },
  });

  await page.goto(`/auth/confirm?token_hash=${token}&type=email&next=/app`);

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("banner")).toContainText(shopName);
});

test("a used or made-up confirmation link goes to the login page", async ({
  page,
}) => {
  await page.goto("/auth/confirm?token_hash=not-a-real-token&type=email");
  await expect(page).toHaveURL(/\/login$/);
});
