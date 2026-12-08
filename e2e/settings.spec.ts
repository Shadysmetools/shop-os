import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-ACC-7: the owner saves settings and a logo; the shop's language becomes
// the default for staff who never picked one. Needs `pnpm db:start`.

const password = "a-good-password-1";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function logIn(page: Page, email: string) {
  await page.goto("/login");
  // No language cookie on purpose: the page starts in Arabic (the default).
  await page.getByLabel("الإيميل").fill(email);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test("owner saves settings and a logo; staff then open the app in the shop's language", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const ownerEmail = `settings-owner-${id}@example.com`;
  await signUp(ownerEmail, { shop_name: `Settings Shop ${id}` }, password);
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(`Settings Shop ${id}`)}`,
    ),
  )[0].id;

  // The owner picked Arabic for himself: his own choice wins over the shop's
  // language. The new cashier below never picked one.
  const ownerContext = await browser.newContext();
  await ownerContext.addCookies([
    { name: "NEXT_LOCALE", value: "ar", url: "http://localhost:3000" },
  ]);
  const owner = await ownerContext.newPage();
  await logIn(owner, ownerEmail);
  await owner.goto("/app/settings");

  await owner.getByLabel("اسم المحل").fill(`New Name ${id}`);
  await owner.getByLabel("العملة").selectOption("SAR");
  await owner.getByLabel("لغة المحل").selectOption("en");
  await owner.getByLabel("اللوجو").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: png,
  });
  await owner.getByRole("button", { name: "احفظ التغييرات" }).click();

  await expect(owner.getByRole("status")).toBeVisible();
  await expect(owner.getByRole("banner")).toContainText(`New Name ${id}`);
  await expect(owner.getByRole("img", { name: "اللوجو" })).toBeVisible();
  // The sample price follows the new currency (PRD 01: SAR shows ر.س).
  await expect(owner.getByText("ر.س")).toBeVisible();

  // Found in the staging regression test: after saving, the dropdowns must
  // show the SAVED values. Otherwise a second save (here: only the phone)
  // quietly writes the old currency and language back.
  await expect(owner.getByLabel("العملة")).toHaveValue("SAR");
  await expect(owner.getByLabel("لغة المحل")).toHaveValue("en");
  await owner.getByLabel("التليفون").fill("01000000009");
  // Wait for this save's request to finish: the "saved" message is still
  // on screen from the first save, so it can't tell us (flaky before).
  await Promise.all([
    owner.waitForResponse(
      (r) =>
        r.request().method() === "POST" && r.url().endsWith("/app/settings"),
    ),
    owner.getByRole("button", { name: "احفظ التغييرات" }).click(),
  ]);
  await owner.reload();
  await expect(owner.getByLabel("العملة")).toHaveValue("SAR");
  await expect(owner.getByLabel("لغة المحل")).toHaveValue("en");
  await expect(owner.getByLabel("التليفون")).toHaveValue("01000000009");

  // A new cashier who never picked a language gets the shop's (English).
  const cashier = await signUp(
    `settings-cashier-${id}@example.com`,
    {},
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const staff = await (await browser.newContext()).newPage();
  await logIn(staff, cashier.user!.email);
  await expect(staff.locator("html")).toHaveAttribute("lang", "en");
  await expect(staff.getByRole("banner")).toContainText(`New Name ${id}`);
});
