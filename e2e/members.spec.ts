import { expect, test, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-ACC-14 (#115): the owner sees the members, changes a role and removes
// someone; the removed person's open tab gets a friendly page on its next
// request; the last owner can't be demoted or removed. Needs local Supabase.

const password = "a-good-password-1";

async function logIn(page: Page, email: string, locale = "en") {
  const setLocale = (value: string) =>
    page
      .context()
      .addCookies([
        { name: "NEXT_LOCALE", value, url: "http://localhost:3000" },
      ]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await setLocale(locale);
}

test("owner changes a role and removes a member; the last owner stays", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Members Shop ${id}`;
  const owner = await signUp(
    `members-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Ahmed Owner" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;
  const saraEmail = `members-sara-${id}@example.com`;
  const sara = await signUp(saraEmail, { full_name: "Sara Cashier" }, password);
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: sara.user!.id,
    role: "cashier",
  });

  // Sara's tab, open the whole time. As a cashier, Low stock is not hers.
  const saraPage = await (await browser.newContext()).newPage();
  await logIn(saraPage, saraEmail);
  await saraPage.goto("/app/low-stock");
  await expect(saraPage.getByText("Not allowed")).toBeVisible();

  // The owner's Staff page: members (above pending invites).
  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email!);
  await page.goto("/app/staff");
  const members = page.getByRole("list", { name: "Members" });
  const rows = members.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  const me = rows.filter({ hasText: "Ahmed Owner" });
  const saraRow = rows.filter({ hasText: "Sara Cashier" });
  await expect(me).toContainText("(you)");
  await expect(me).toContainText("Owner");
  await expect(saraRow).toContainText(saraEmail);
  await expect(saraRow).toContainText("Cashier");
  await expect(saraRow).toContainText(/Joined \w+/);
  const headings = await page
    .getByRole("heading", { level: 2 })
    .allInnerTexts();
  expect(headings.indexOf("Members")).toBeLessThan(
    headings.indexOf("Pending invites"),
  );

  // Cashier -> manager: saved, and her NEXT page already knows.
  await saraRow.getByLabel("Works as").selectOption("manager");
  await saraRow.getByRole("button", { name: "Save role" }).click();
  await expect(saraRow.getByRole("status")).toContainText("Role saved");
  await expect(saraRow).toContainText("Manager");
  await saraPage.reload();
  await expect(
    saraPage.getByRole("heading", { name: "Low stock" }),
  ).toBeVisible();

  // The last owner: demote and remove are refused, with the reason.
  await me.getByLabel("Works as").selectOption("manager");
  await me.getByRole("button", { name: "Save role" }).click();
  await expect(me.getByRole("alert")).toHaveText(
    "The shop needs at least one owner, so you can't do this.",
  );
  await me.getByRole("button", { name: "Remove" }).click();
  await me.getByRole("button", { name: "Yes, remove" }).click();
  await expect(me.getByRole("alert")).toContainText("at least one owner");
  await page.reload();
  await expect(rows.filter({ hasText: "Ahmed Owner" })).toContainText("Owner");

  // Remove Sara: it asks first, with the focus on the safe "Keep"; "Keep"
  // changes nothing and puts the focus back on Remove.
  await saraRow.getByRole("button", { name: "Remove" }).click();
  await expect(saraRow.getByRole("button", { name: "Keep" })).toBeFocused();
  await expect(saraRow).toContainText(
    "Remove Sara Cashier? They lose access right away.",
  );
  await saraRow.getByRole("button", { name: "Keep" }).click();
  await expect(rows).toHaveCount(2);
  await expect(saraRow.getByRole("button", { name: "Remove" })).toBeFocused();
  await saraRow.getByRole("button", { name: "Remove" }).click();
  await saraRow.getByRole("button", { name: "Yes, remove" }).click();
  await expect(rows).toHaveCount(1);

  // Her open tab: the next request finds no shop, on any /app page.
  await saraPage.reload();
  await expect(
    saraPage.getByRole("heading", { name: "You're not in a shop right now" }),
  ).toBeVisible();
  await expect(
    saraPage.getByRole("navigation", { name: "Main menu" }),
  ).toHaveCount(0);
  await saraPage.goto("/app/products");
  await expect(
    saraPage.getByRole("heading", { name: "You're not in a shop right now" }),
  ).toBeVisible();
});

test("Arabic: the members list is right to left; a manager gets مش مسموحلك", async ({
  browser,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const shopName = `Members AR ${id}`;
  const owner = await signUp(
    `members-ar-owner-${id}@example.com`,
    { shop_name: shopName, full_name: "Mona Owner" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin(
      "GET",
      `shops?select=id&name=eq.${encodeURIComponent(shopName)}`,
    ),
  )[0].id;
  const manager = await signUp(
    `members-ar-manager-${id}@example.com`,
    {},
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: manager.user!.id,
    role: "manager",
  });

  const page = await (await browser.newContext()).newPage();
  await logIn(page, owner.user!.email!, "ar");
  await page.goto("/app/staff");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const rows = page
    .getByRole("list", { name: "الموجودين في المحل" })
    .getByRole("listitem");
  await expect(rows).toHaveCount(2);
  // The role picker ("بيشتغل") shows each person's role.
  await expect(
    rows.filter({ hasText: manager.user!.email! }).getByLabel("بيشتغل"),
  ).toHaveValue("manager");

  const managerPage = await (await browser.newContext()).newPage();
  await logIn(managerPage, manager.user!.email!, "ar");
  await managerPage.goto("/app/staff");
  await expect(
    managerPage.getByRole("heading", { name: "مش مسموحلك" }),
  ).toBeVisible();
  await expect(managerPage.getByText("Mona Owner")).toHaveCount(0);
});
