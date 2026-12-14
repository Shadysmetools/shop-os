import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-CON-5 (#26): notes on a contact's page. Needs local Supabase
// (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Notes ${id}`;
  const owner = await signUp(
    `notes-owner-${id}@example.com`,
    { shop_name: name, full_name: "Ahmed Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const cashier = await signUp(
    `notes-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  const added = await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: "Ustaz Mahmoud",
    phone: "+201001234567",
  });
  expect(added.status, JSON.stringify(added.body)).toBe(201);
  return {
    shopId,
    contactId: rowsOf(added)[0].id as string,
    owner: owner.user!.email,
    cashier: cashier.user!.email,
  };
}

async function logIn(browser: Browser, email: string) {
  const context = await browser.newContext();
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  return page;
}

const notes = (page: Page) =>
  page.getByRole("list", { name: "Notes" }).getByRole("listitem");

test("a note shows my name and the time; a cashier deletes only their own", async ({
  browser,
}) => {
  const shop = await makeShop();
  const owner = await logIn(browser, shop.owner);
  await owner.goto(`/app/contacts/${shop.contactId}`);
  await expect(owner.getByText("No notes yet.")).toBeVisible();

  // Empty: refused, and the box says why.
  const add = owner.getByRole("button", { name: "Add note" });
  await add.click();
  await expect(owner.getByText("Write the note first")).toBeVisible();

  await owner.getByLabel("New note").fill("Pays on Thursdays");
  await add.click();
  await expect(notes(owner)).toHaveCount(1);
  await expect(notes(owner)).toContainText("Pays on Thursdays");
  await expect(notes(owner)).toContainText("Ahmed Samy");
  await expect(notes(owner)).toContainText(String(new Date().getFullYear()));
  await expect(owner.getByLabel("New note")).toHaveValue("");

  // The cashier sees it (first name only) with no Delete on it.
  const cashier = await logIn(browser, shop.cashier);
  await cashier.goto(`/app/contacts/${shop.contactId}`);
  await expect(notes(cashier)).toContainText("Ahmed");
  await expect(notes(cashier)).not.toContainText("Samy");
  await expect(notes(cashier).getByRole("button")).toHaveCount(0);

  // Their own is on top, and they can delete it: asked first.
  await cashier.getByLabel("New note").fill("Call after 5");
  await cashier.getByRole("button", { name: "Add note" }).click();
  await expect(notes(cashier)).toHaveCount(2);
  await expect(notes(cashier).first()).toContainText("Call after 5");
  await cashier.getByRole("button", { name: "Delete" }).click();
  await cashier.getByRole("button", { name: "No, keep it" }).click();
  await expect(notes(cashier)).toHaveCount(2);
  await cashier.getByRole("button", { name: "Delete" }).click();
  await cashier.getByRole("button", { name: "Yes, delete" }).click();
  await expect(notes(cashier)).toHaveCount(1);
  await expect(notes(cashier)).toContainText("Pays on Thursdays");

  // The owner deletes any note, also one the cashier wrote.
  await cashier.getByLabel("New note").fill("From the cashier");
  await cashier.getByRole("button", { name: "Add note" }).click();
  await expect(notes(cashier)).toHaveCount(2);
  await owner.reload();
  await notes(owner)
    .filter({ hasText: "From the cashier" })
    .getByRole("button", { name: "Delete" })
    .click();
  await owner.getByRole("button", { name: "Yes, delete" }).click();
  await expect(notes(owner)).toHaveCount(1);
});

test("50 notes, then Load more shows the older ones", async ({ browser }) => {
  const shop = await makeShop();
  await asAdmin(
    "POST",
    "contact_notes",
    Array.from({ length: 51 }, (_, i) => ({
      shop_id: shop.shopId,
      contact_id: shop.contactId,
      body: `Note ${i + 1}.`,
    })),
  );
  const page = await logIn(browser, shop.owner);
  await page.goto(`/app/contacts/${shop.contactId}`);
  await expect(notes(page)).toHaveCount(50);
  await expect(notes(page).first()).toContainText("Note 51.");
  await page.getByRole("link", { name: "Load more" }).click();
  await expect(notes(page)).toHaveCount(51);
  await expect(notes(page).last()).toContainText("Note 1.");
  await expect(page.getByRole("link", { name: "Load more" })).toHaveCount(0);
});

test("in Arabic, an English name sits on the right, under the note", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .context()
    .addCookies([{ name: "NEXT_LOCALE", value: "ar", url: origin }]);
  await page.goto(`/app/contacts/${shop.contactId}`);
  await page.getByLabel("ملاحظة جديدة").fill("بيدفع كل خميس");
  await page.getByRole("button", { name: "ضيف الملاحظة" }).click();
  const right = async (text: string) => {
    const box = (await page
      .getByRole("list", { name: "الملاحظات" })
      .getByText(text, { exact: true })
      .boundingBox())!;
    return Math.round(box.x + box.width);
  };
  const edge = await right("بيدفع كل خميس");
  // The text itself, not a full-width box around it.
  const name = page.getByText("Ahmed Samy", { exact: true });
  expect((await name.boundingBox())!.width).toBeLessThan(150);
  expect(Math.abs((await right("Ahmed Samy")) - edge)).toBeLessThan(3);
});

test("slow answers: nothing is added twice, lost or cut", async ({
  browser,
}) => {
  const shop = await makeShop();
  const page = await logIn(browser, shop.owner);
  await page.goto(`/app/contacts/${shop.contactId}`);
  const box = page.getByLabel("New note");
  const add = page.getByRole("button", { name: "Add note" });

  // Too long: it says so, instead of quietly cutting what was pasted.
  await box.fill("x".repeat(301));
  await add.click();
  await expect(
    page.getByText("A note must be 300 characters or less"),
  ).toBeVisible();
  await expect(box).toHaveValue("x".repeat(301));

  // Every save now waits for answer().
  let answer!: () => void;
  let sent = 0;
  const hold = () => {
    const released = new Promise<void>((resolve) => (answer = resolve));
    return page.route("**/app/contacts/**", async (route) => {
      if (route.request().method() === "POST") {
        sent++;
        await released;
      }
      await route.continue();
    });
  };
  await hold();
  await box.fill("First");
  await box.press("Enter");
  await box.press("Enter");
  await expect(add).toBeDisabled();
  await box.fill("Typed while saving");
  answer();
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page)).toContainText("First");
  await expect(box).toHaveValue("Typed while saving");
  expect(sent).toBe(1);

  // Deleting: too late for "keep". Then the focus goes to the heading, not
  // back to the top of the page.
  await page.unrouteAll({ behavior: "wait" });
  await hold();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(
    page.getByRole("button", { name: "No, keep it" }),
  ).toBeDisabled();
  answer();
  await expect(page.getByText("No notes yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Notes" })).toBeFocused();

  // Already typing the next note while the old one is deleted: the cursor
  // stays in the box.
  await page.unrouteAll({ behavior: "wait" });
  await add.click();
  await expect(notes(page)).toHaveCount(1);
  await hold();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await box.fill("Next");
  answer();
  await expect(page.getByText("No notes yet.")).toBeVisible();
  await expect(box).toBeFocused();
});
