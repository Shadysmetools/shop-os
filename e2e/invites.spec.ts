import { expect, test, type Page } from "@playwright/test";

import { signUp } from "../src/test/local-supabase";

// T-ACC-6: the owner invites a cashier by email; the cashier opens the link
// from the email, joins, and lands in the shop. The email is read from
// Mailpit, the mail catcher inside the local Supabase stack.
// Needs local Supabase (`pnpm db:start`).

const mailpit = "http://127.0.0.1:54324";
const password = "a-good-password-1";

async function linkFromEmail(to: string): Promise<string> {
  // Emails arrive within a second or two; poll briefly.
  for (let i = 0; i < 20; i++) {
    const search = await fetch(
      `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
    ).then((r) => r.json());
    const id = search.messages?.[0]?.ID;
    if (id) {
      const message = await fetch(`${mailpit}/api/v1/message/${id}`).then((r) =>
        r.json(),
      );
      // Supabase sends HTML only: take the link from href="…" and undo
      // the HTML escaping of "&".
      const href = String(message.HTML).match(
        /href="(http[^"]*\/auth\/confirm\?[^"]*)"/,
      )?.[1];
      if (href) return href.replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No invite email for ${to}`);
}

async function useEnglish(page: Page) {
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
}

test("owner invites a cashier by email; the cashier joins the shop", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Invite Shop ${id}`;
  const ownerEmail = `inv-owner-${id}@example.com`;
  const cashierEmail = `inv-cashier-${id}@example.com`;
  await signUp(ownerEmail, { shop_name: shopName }, password);

  // Owner: Staff page → invite → it shows as pending.
  const owner = await (await browser.newContext()).newPage();
  await useEnglish(owner);
  await owner.goto("/login");
  await owner.getByLabel("Email").fill(ownerEmail);
  await owner.getByLabel("Password").fill(password);
  await owner.getByRole("button", { name: "Log in" }).click();
  await expect(owner).toHaveURL(/\/app$/);

  await owner.goto("/app/staff");
  await owner.getByLabel("Email").fill(cashierEmail);
  await owner.getByLabel("Role").selectOption("cashier");
  await owner.getByRole("button", { name: "Send invite" }).click();
  const pending = owner.getByRole("list", { name: "Pending invites" });
  await expect(pending).toContainText(cashierEmail);

  // Cashier: opens the link from the email in a fresh browser.
  const cashier = await (await browser.newContext()).newPage();
  await useEnglish(cashier);
  await cashier.goto(await linkFromEmail(cashierEmail));
  await expect(cashier).toHaveURL(/\/invite\//);
  await expect(cashier.getByText(shopName)).toBeVisible();
  await cashier.getByRole("button", { name: "Join" }).click();

  await expect(cashier).toHaveURL(/\/app$/);
  await expect(cashier.getByRole("banner")).toContainText(shopName);
  // A cashier: no Staff link (T-ACC-5).
  await expect(
    cashier.getByRole("navigation").getByRole("link", { name: "Staff" }),
  ).toHaveCount(0);

  // The same link a second time: a clear error, nothing changes.
  await cashier.goBack();
  await cashier.reload();
  await expect(cashier.getByText("already been used")).toBeVisible();

  // Owner: the invite is no longer pending.
  await owner.reload();
  await expect(owner.getByText(cashierEmail)).toHaveCount(0);
});

test("an owner can cancel a pending invite", async ({ page }) => {
  const id = crypto.randomUUID().slice(0, 8);
  const ownerEmail = `inv-cancel-${id}@example.com`;
  await signUp(ownerEmail, { shop_name: `Cancel Shop ${id}` }, password);

  await useEnglish(page);
  await page.goto("/login");
  await page.getByLabel("Email").fill(ownerEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/staff");
  const invitee = `inv-cancelled-${id}@example.com`;
  await page.getByLabel("Email").fill(invitee);
  await page.getByRole("button", { name: "Send invite" }).click();
  const pending = page.getByRole("list", { name: "Pending invites" });
  await expect(pending).toContainText(invitee);

  await pending.getByRole("button", { name: "Cancel" }).click();
  // (The "Invite sent to …" note above the form still names the email.)
  await expect(
    page.getByRole("listitem").filter({ hasText: invitee }),
  ).toHaveCount(0);
});
