import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  asAdmin,
  createUser,
  rowsOf,
  signUp,
} from "../src/test/local-supabase";
import {
  codeFromEmail,
  countEmails,
  linkFromEmail,
  textOfEmail,
} from "./mailpit";

// T-ACC-16: a real invite email ("Ahmed Owner invited you to <shop> as
// Manager"), expired invites with "Send again", a fresh link for an old
// email link, and 20 invites a day. Emails are read from Mailpit.
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";

async function englishPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  return page;
}

async function ownerOnStaffPage(browser: Browser, id: string) {
  const shopName = `Mail Shop ${id}`;
  const email = `mail-owner-${id}@example.com`;
  const owner = await signUp(
    email,
    { shop_name: shopName, full_name: "Ahmed Owner" },
    password,
  );
  const page = await englishPage(browser);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/app/staff");
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id as string;
  return { page, shopName, shopId, ownerId: owner.user!.id };
}

async function invite(page: Page, email: string, role: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Role").selectOption(role);
  await page.getByRole("button", { name: "Send invite" }).click();
}

test("the email says who, where and as what; an old link gets a fresh one", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const { page: owner, shopName } = await ownerOnStaffPage(browser, id);

  // Someone with an account already: the magic-link email.
  const existing = `mail-existing-${id}@example.com`;
  await createUser(existing);
  await invite(owner, existing, "manager");
  await expect(owner.getByText(`Invite sent to ${existing}`)).toBeVisible();
  const text = await textOfEmail(existing);
  expect(text).toContain(`Ahmed Owner invited you to ${shopName} as Manager.`);
  expect(text).toContain(
    `Ahmed Owner بيدعوك تشتغل في ${shopName} كـ مدير المحل.`,
  );

  // A brand-new email: the sign-up email, as a short invite with no
  // account-supplied words (anyone can make those); the page has the rest.
  const fresh = `mail-new-${id}@example.com`;
  await invite(owner, fresh, "cashier");
  await expect(owner.getByText(`Invite sent to ${fresh}`)).toBeVisible();
  const newText = await textOfEmail(fresh);
  expect(newText).toContain("You've been invited to a shop on Shop OS.");
  expect(newText).not.toContain(shopName);
  expect(newText).not.toContain("Type this code to confirm");

  // Open the link once (it works), then again elsewhere: too old/used.
  const link = await linkFromEmail(fresh);
  const first = await englishPage(browser);
  await first.goto(link);
  await expect(first).toHaveURL(/\/invite\//);
  await expect(first.getByText(shopName)).toBeVisible();
  const later = await englishPage(browser);
  await later.goto(link);
  await expect(later).toHaveURL(/\/invite\/[\w-]+\?link=expired$/);
  await expect(
    later.getByText(/The link in your email is too old/),
  ).toBeVisible();
  // One email a minute per invite: pretend the first went out earlier.
  await asAdmin("PATCH", `invites?email=eq.${fresh}`, {
    email_sent_at: new Date(Date.now() - 120_000).toISOString(),
  });
  const before = await countEmails(fresh);
  await later.getByRole("button", { name: "Send me a fresh link" }).click();
  await expect(
    later.getByText(/check the invited email's inbox/),
  ).toBeVisible();

  // The fresh link (now a magic link: the account exists) joins the shop.
  expect(await textOfEmail(fresh)).toContain(`invited you to ${shopName}`);
  await later.goto(await linkFromEmail(fresh, before));
  await later.getByRole("button", { name: "Join" }).click();
  await expect(later).toHaveURL(/\/app$/);
  await expect(later.getByRole("banner")).toContainText(shopName);
});

test("an expired invite shows Expired and can be sent again", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const { page: owner, shopName, shopId } = await ownerOnStaffPage(browser, id);
  const email = `mail-expired-${id}@example.com`;
  await invite(owner, email, "cashier");
  await expect(owner.getByText(`Invite sent to ${email}`)).toBeVisible();
  await asAdmin("PATCH", `invites?shop_id=eq.${shopId}`, {
    expires_at: new Date(Date.now() - 60_000).toISOString(),
  });

  // Supabase sends one email per address per second locally (60 s on
  // hosted); in real life "Send again" only shows up days later.
  await owner.waitForTimeout(1500);
  await owner.reload();
  const pending = owner.getByRole("list", { name: "Pending invites" });
  const row = pending.getByRole("listitem").filter({ hasText: email });
  await expect(row).toContainText("Expired");
  const before = await countEmails(email);
  await row.getByRole("button", { name: "Send again" }).click();
  await expect(row).not.toContainText("Expired");
  await expect(pending.getByRole("listitem")).toHaveCount(1);

  const invitee = await englishPage(browser);
  await invitee.goto(await linkFromEmail(email, before));
  await invitee.getByRole("button", { name: "Join" }).click();
  await expect(invitee.getByRole("banner")).toContainText(shopName);
});

test("20 invites a day: the 21st shows the limit", async ({ browser }) => {
  const id = crypto.randomUUID().slice(0, 8);
  const { page: owner, shopId, ownerId } = await ownerOnStaffPage(browser, id);
  await asAdmin(
    "POST",
    "invites",
    Array.from({ length: 20 }, (_, i) => ({
      shop_id: shopId,
      email: `mail-bulk-${i}-${id}@example.com`,
      role: "cashier",
      token_hash: crypto.randomUUID().replaceAll("-", "").repeat(2),
      invited_by: ownerId,
    })),
  );
  await invite(owner, `mail-21-${id}@example.com`, "cashier");
  await expect(
    owner.getByText(
      "You've sent 20 invites today. You can send more tomorrow.",
    ),
  ).toBeVisible();
});

test("invited once, then signs up as an owner: still gets the code", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const { page: owner } = await ownerOnStaffPage(browser, id);
  const email = `mail-later-owner-${id}@example.com`;
  await invite(owner, email, "cashier");
  await expect(owner.getByText(`Invite sent to ${email}`)).toBeVisible();
  // One email per address per second (locally).
  await owner.waitForTimeout(1500);

  const page = await englishPage(browser);
  const before = await countEmails(email);
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Later Owner");
  await page.getByLabel("Shop name").fill(`Own Shop ${id}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create my shop" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  const code = await codeFromEmail(email, before);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page).not.toHaveURL(/\/verify-email$/);
});
