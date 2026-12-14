import { expect, test, type Browser, type Page } from "@playwright/test";

import { asAdmin, rowsOf, signUp } from "../src/test/local-supabase";

// T-CON-2 (#23): the customer and supplier screens. A cashier adds a
// customer on a phone (Arabic) with only a name and a phone; the owner adds,
// finds and edits a supplier on a computer (English).
// Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";
const phone = { width: 390, height: 844 };

const newMobile = () =>
  `010${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Contacts ${id}`;
  const owner = await signUp(
    `contacts-owner-${id}@example.com`,
    { shop_name: name },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const cashier = await signUp(
    `contacts-cashier-${id}@example.com`,
    {},
    password,
  );
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: cashier.user!.id,
    role: "cashier",
  });
  return {
    id,
    shopId,
    owner: owner.user!.email,
    cashier: cashier.user!.email,
  };
}

async function logIn(
  browser: Browser,
  email: string,
  locale: "ar" | "en",
  options: Parameters<Browser["newContext"]>[0] = {},
) {
  const page = await (await browser.newContext(options)).newPage();
  const setLocale = (value: string) =>
    page.context().addCookies([{ name: "NEXT_LOCALE", value, url: origin }]);
  await setLocale("en");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await setLocale(locale);
  return page;
}

const contactsOf = async (shopId: string) =>
  rowsOf(await asAdmin("GET", `contacts?shop_id=eq.${shopId}`));
async function addContacts(rows: Record<string, unknown>[]) {
  const res = await asAdmin("POST", "contacts", rows);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res);
}
const visibleNames = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("link", { name: /^(Customer|Supplier|Both) / })
    .filter({ visible: true });

test("a cashier on a phone adds a customer with only a name and phone", async ({
  browser,
}) => {
  const { shopId, cashier } = await makeShop();
  const page = await logIn(browser, cashier, "ar", { viewport: phone });

  await page.goto("/app/more");
  await page
    .getByRole("main")
    .getByRole("link", { name: "العملاء والموردين" })
    .click();
  await page.getByRole("link", { name: "ضيف أول عميل أو مورد" }).click();

  // Three fields; the rest under "More details", without a credit limit.
  const main = page.getByRole("main");
  await expect(main.getByRole("textbox").filter({ visible: true })).toHaveCount(
    2,
  );
  await expect(main.getByLabel("النوع")).toHaveValue("customer");
  await page.getByText("تفاصيل أكتر").click();
  await expect(main.getByLabel("العنوان")).toBeVisible();
  await expect(main.getByLabel("أقصى مبلغ آجل")).toHaveCount(0);

  const mobile = newMobile();
  await page.getByLabel("الاسم").fill("الأسطى محمود");
  await page.getByLabel("الموبايل").fill("0100");
  await page.getByRole("button", { name: "احفظ" }).click();
  await expect(page.getByText(/الرقم ده مش مظبوط/)).toBeVisible();
  await expect(page.getByLabel("الموبايل")).toBeFocused();
  await page.getByLabel("الموبايل").fill(mobile);
  await page.getByRole("button", { name: "احفظ" }).click();

  // His page: the number as people write it, with Call and WhatsApp.
  await expect(
    page.getByRole("heading", { name: "الأسطى محمود" }),
  ).toBeVisible();
  await expect(page.getByText(mobile)).toBeVisible();
  await expect(page.getByRole("link", { name: "اتصل" })).toHaveAttribute(
    "href",
    `tel:+2${mobile}`,
  );
  await expect(page.getByRole("link", { name: "واتساب" })).toHaveAttribute(
    "href",
    `https://wa.me/2${mobile}`,
  );
  expect(await contactsOf(shopId)).toMatchObject([
    { phone: `+2${mobile}`, type: "customer", credit_limit: null },
  ]);

  // The same person again, typed another way: refused, what I typed stays.
  await page.goto("/app/contacts/new");
  await page.getByLabel("الاسم").fill("محمود تاني");
  await page.getByLabel("الموبايل").fill(`+2 ${mobile}`);
  await page.getByRole("button", { name: "احفظ" }).click();
  await expect(page.getByText(/الرقم ده متسجل قبل كده/)).toBeVisible();
  await expect(page.getByLabel("الاسم")).toHaveValue("محمود تاني");
  expect(await contactsOf(shopId)).toHaveLength(1);

  // Nothing is wider than the phone.
  for (const path of ["/app/contacts", "/app/contacts/new"]) {
    await page.goto(path);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
});

test("the owner adds a supplier with every detail, finds it under Suppliers, edits it", async ({
  browser,
}) => {
  const { shopId, owner } = await makeShop();
  await addContacts([
    {
      shop_id: shopId,
      name: "Customer One",
      type: "customer",
      created_at: "2026-01-01T10:00:00Z", // the list is newest first
      phone: `+2${newMobile()}`,
    },
    {
      shop_id: shopId,
      name: "Both Two",
      type: "both",
      created_at: "2026-01-02T10:00:00Z",
      phone: `+2${newMobile()}`,
    },
  ]);
  const page = await logIn(browser, owner, "en");
  await page
    .getByRole("navigation", { name: "Main menu" })
    .getByRole("link", { name: "Contacts" })
    .click();
  const tab = (name: string) =>
    page
      .getByRole("navigation", { name: "Show" })
      .getByRole("link", { name, exact: true });
  await expect(tab("All")).toHaveAttribute("aria-current", "page");
  await expect(visibleNames(page)).toHaveCount(2);

  // From the Suppliers tab, the form starts as a supplier.
  await tab("Suppliers").click();
  await expect(visibleNames(page)).toHaveText(["Both Two"]);
  await page.getByRole("link", { name: "Add contact" }).click();
  await expect(page.getByLabel("Type")).toHaveValue("supplier");
  await page.getByLabel("Name").fill("Supplier Three");
  await page.getByLabel("Phone").fill(newMobile());
  await page.getByText("More details").click();
  await page.getByLabel("Email").fill("three@example.com");
  await page.getByLabel("Address").fill("Cairo, Ramses");
  await page.getByLabel("Tax number").fill("123-456");
  await page.getByLabel("Credit limit").fill("5000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("heading", { name: "Supplier Three" }),
  ).toBeVisible();
  const main = page.getByRole("main");
  for (const text of [
    "Supplier",
    "three@example.com",
    "Cairo, Ramses",
    "123-456",
    /EGP\s5,000\.00/,
  ])
    await expect(main.getByText(text).first()).toBeVisible();

  // Edit: every field is there with its value; an emptied one is cleared.
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByLabel("Credit limit")).toHaveValue("5000.00");
  await page.getByLabel("Name").fill("Supplier Renamed");
  await page.getByLabel("Email").fill("");
  await page.getByLabel("Credit limit").fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("heading", { name: "Supplier Renamed" }),
  ).toBeVisible();
  await expect(main.getByText("Email")).toHaveCount(0);
  await expect(main.getByText("Credit limit")).toHaveCount(0);

  await page.getByRole("link", { name: "All contacts" }).click();
  await tab("Suppliers").click();
  await expect(visibleNames(page)).toHaveText(["Supplier Renamed", "Both Two"]);
  await tab("Customers").click();
  await expect(visibleNames(page)).toHaveText(["Both Two", "Customer One"]);
});

test("a long list has pages that stay on the same tab", async ({ browser }) => {
  const { shopId, owner } = await makeShop();
  await addContacts(
    Array.from({ length: 30 }, (_, n) => ({
      shop_id: shopId,
      type: "supplier",
      name: `Supplier ${n}`,
      phone: `+2${newMobile()}`,
    })),
  );
  const page = await logIn(browser, owner, "en");
  await page.goto("/app/contacts?type=supplier");
  await expect(visibleNames(page)).toHaveCount(25);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/type=supplier&page=2$/);
  await expect(visibleNames(page)).toHaveCount(5);
  await expect(page.getByText("30 contacts · Page 2 of 2")).toBeVisible();
});

test("another shop's contact, or a made-up one, is not found", async ({
  browser,
}) => {
  const mine = await makeShop();
  const other = await makeShop();
  const [theirs] = await addContacts([
    {
      shop_id: other.shopId,
      name: "Customer Secret",
      phone: `+2${newMobile()}`,
    },
  ]);
  const page = await logIn(browser, mine.owner, "en");
  for (const id of [theirs.id, "not-an-id"])
    for (const path of [`/app/contacts/${id}`, `/app/contacts/${id}/edit`]) {
      await page.goto(path);
      await expect(
        page.getByText("This page could not be found"),
      ).toBeVisible();
      await expect(page.getByText("Customer Secret")).toHaveCount(0);
    }
});

// T-ACC-17: Save tapped before the page's scripts arrive still saves.
test("Save works before the page is ready", async ({ browser }) => {
  const { shopId, owner } = await makeShop();
  const page = await logIn(browser, owner, "en", { javaScriptEnabled: false });
  await page.goto("/app/contacts/new");
  await page.getByLabel("Name").fill("Customer Early");
  await page.getByLabel("Phone").fill(newMobile());
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("heading", { name: "Customer Early" }),
  ).toBeVisible();
  const [early] = await contactsOf(shopId);

  // Refused: what I typed is still there, "More details" too.
  await page.goto("/app/contacts/new");
  await page.getByLabel("Name").fill("Customer Again");
  await page
    .getByLabel("Phone")
    .fill((early.phone as string).replace("+2", ""));
  await page.getByText("More details").click();
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("This email isn't right")).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue("Customer Again");
  await page.getByLabel("Email").fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByText("Phone already used by another contact"),
  ).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue("Customer Again");
  expect(await contactsOf(shopId)).toHaveLength(1);

  // Edit, refused, then saved: only my change is sent.
  await page.goto(`/app/contacts/${early.id}/edit`);
  await page.getByLabel("Name").fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter a name")).toBeVisible();
  await asAdmin("PATCH", `contacts?id=eq.${early.id}`, { address: "Giza" });
  await page.getByLabel("Name").fill("Customer Late");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("heading", { name: "Customer Late" }),
  ).toBeVisible();
  await expect(page.getByText("Giza")).toBeVisible();
});

test("an old link past the last page opens the last page", async ({
  browser,
}) => {
  const { shopId, owner } = await makeShop();
  await addContacts([
    { shop_id: shopId, name: "Customer Only", phone: `+2${newMobile()}` },
  ]);
  const page = await logIn(browser, owner, "en");
  await page.goto("/app/contacts?type=customer&page=9");
  await expect(page).toHaveURL(/\/app\/contacts\?type=customer$/);
  await expect(visibleNames(page)).toHaveText(["Customer Only"]);
});

// T-CON-3: results while typing, without a button.
test("typing part of a name or phone finds the contact", async ({
  browser,
}) => {
  const { shopId, cashier } = await makeShop();
  await addContacts([
    {
      shop_id: shopId,
      name: "أحمد علي",
      type: "customer",
      phone: "+201001234567",
    },
    { shop_id: shopId, name: "منى", phone: "+201112223334", type: "supplier" },
  ]);
  const page = await logIn(browser, cashier, "ar", { viewport: phone });
  await page.goto("/app/contacts");
  const box = page.getByRole("searchbox", { name: "ابحث بالاسم أو الرقم" });
  const list = page.getByRole("main").getByRole("listitem");
  await expect(list).toHaveCount(2);

  // No hamza; the box keeps the focus, so I can go on typing.
  await box.pressSequentially("احمد", { delay: 40 });
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("أحمد علي");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("احمد");

  // A phone the way people type it, in Arabic digits too.
  await box.fill("٠١١١ ٢٢٢");
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("منى");

  // The tab and the search work together, and the box keeps the text.
  await page.getByRole("link", { name: "العملاء", exact: true }).click();
  await expect(page.getByText("مفيش حد بالاسم أو الرقم ده")).toBeVisible();
  await expect(box).toHaveValue("٠١١١ ٢٢٢");
  await page.getByRole("link", { name: "امسح البحث" }).click();
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("أحمد علي");
  await expect(box).toHaveValue("");
  await expect(page).toHaveURL(/\/app\/contacts\?type=customer$/);
});

test("fast typing asks once, for the last text", async ({ browser }) => {
  const { shopId, owner } = await makeShop();
  await addContacts([
    { shop_id: shopId, name: "Customer Delta", phone: `+2${newMobile()}` },
    { shop_id: shopId, name: "Customer Omar", phone: `+2${newMobile()}` },
  ]);
  const page = await logIn(browser, owner, "en");
  await page.goto("/app/contacts?page=1");
  const asked: string[] = [];
  page.on("request", (request) => {
    const q = new URL(request.url()).searchParams.get("q");
    if (q) asked.push(q);
  });
  await page
    .getByRole("searchbox", { name: "Search by name or phone" })
    .pressSequentially("delta", { delay: 30 });
  await expect(visibleNames(page)).toHaveText(["Customer Delta"]);
  await expect(page).toHaveURL(/\/app\/contacts\?q=delta$/);
  // Not one request per letter (a slow computer may pause once).
  expect(asked.at(-1)).toBe("delta");
  expect(new Set(asked).size).toBeLessThan(3);

  // Open the contact, then Back: the search is still there.
  await visibleNames(page).click();
  await expect(
    page.getByRole("heading", { name: "Customer Delta" }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("searchbox")).toHaveValue("delta");
  await expect(visibleNames(page)).toHaveText(["Customer Delta"]);
});

test("search works before the page is ready: Enter", async ({ browser }) => {
  const { shopId, owner } = await makeShop();
  await addContacts([
    {
      shop_id: shopId,
      name: "Customer Delta",
      type: "customer",
      phone: `+2${newMobile()}`,
    },
    {
      shop_id: shopId,
      name: "Supplier Delta",
      type: "supplier",
      phone: `+2${newMobile()}`,
    },
  ]);
  const page = await logIn(browser, owner, "en", { javaScriptEnabled: false });
  await page.goto("/app/contacts?type=supplier");
  await page.getByRole("searchbox").fill("delta");
  await page.getByRole("searchbox").press("Enter");
  await expect(visibleNames(page)).toHaveText(["Supplier Delta"]);
});

test("a tap right after typing wins, and the box shows the list's search", async ({
  browser,
}) => {
  const { shopId, owner } = await makeShop();
  await addContacts([
    { shop_id: shopId, name: "Customer Delta", phone: `+2${newMobile()}` },
  ]);
  const page = await logIn(browser, owner, "en");
  await page.goto("/app/contacts");
  const box = page.getByRole("searchbox");
  await box.pressSequentially("delta");
  await expect(page).toHaveURL(/q=delta$/);

  // Clear, with the focus still in the box (iPhone Safari keeps it there).
  await box.fill("nobody");
  await expect(page).toHaveURL(/q=nobody$/);
  await box.focus();
  const tap = (name: string | RegExp) =>
    page
      .getByRole("main")
      .getByRole("link", { name })
      .evaluate((link: HTMLElement) => link.click());
  await tap("Clear search");
  await expect(visibleNames(page)).toHaveCount(1);
  await expect(box).toHaveValue("");

  // A slow network: the contact still opens, the waiting search is dropped.
  await page.route(/\/app\/contacts\/[0-9a-f-]{36}/, async (route) => {
    await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });
  await box.pressSequentially("d");
  await tap("Customer Delta");
  await expect(
    page.getByRole("heading", { name: "Customer Delta" }),
  ).toBeVisible();
});

test("what I type before the page is ready is searched when it is", async ({
  browser,
}) => {
  const { shopId, owner } = await makeShop();
  await addContacts([
    { shop_id: shopId, name: "Customer Delta", phone: `+2${newMobile()}` },
    { shop_id: shopId, name: "Customer Omar", phone: `+2${newMobile()}` },
  ]);
  const page = await logIn(browser, owner, "en");
  let scriptsMayLoad = () => {};
  const typed = new Promise<void>((done) => (scriptsMayLoad = done));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await typed;
    await route.continue();
  });
  await page.goto("/app/contacts", { waitUntil: "commit" });
  await page.getByRole("searchbox").fill("delta");
  scriptsMayLoad();
  await expect(visibleNames(page)).toHaveText(["Customer Delta"]);
  await expect(page.getByRole("searchbox")).toHaveValue("delta");
});
