import { expect, test, type Browser, type Page } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";

import {
  asAdmin,
  asUser,
  rowsOf,
  signUp,
  type TestUser,
} from "../src/test/local-supabase";

// T-PUR-1: purchase orders on the screens. Hoda (owner) orders from her
// supplier; Karim (cashier) can't see purchase orders at all (they are cost
// prices). Needs local Supabase (`pnpm db:start`).

const password = "a-good-password-1";
const origin = "http://localhost:3000";

async function makeShop() {
  const id = crypto.randomUUID().slice(0, 8);
  const name = `Buy ${id}`;
  const add = async (table: string, row: object) => {
    const added = await asAdmin("POST", table, row);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    return rowsOf(added)[0];
  };
  const { user: hoda } = await signUp(
    `buy-owner-${id}@example.com`,
    { shop_name: name, full_name: "Hoda Samy" },
    password,
  );
  const shopId = rowsOf(
    await asAdmin("GET", `shops?select=id&name=eq.${encodeURIComponent(name)}`),
  )[0].id as string;
  const { user: karim } = await signUp(
    `buy-cashier-${id}@example.com`,
    { full_name: "Karim Nabil" },
    password,
  );
  await add("shop_members", {
    shop_id: shopId,
    user_id: karim!.id,
    role: "cashier",
  });
  await add("contacts", {
    shop_id: shopId,
    type: "supplier",
    name: "Nile Cosmetics",
    phone: "+201001110001",
  });
  await add("contacts", {
    shop_id: shopId,
    type: "customer",
    name: "Nile Customer",
    phone: "+201001110002",
  });
  for (const [name_en, cost] of [
    ["Face cream", 2500],
    ["Hair oil", 0],
  ] as const) {
    const product = await add("products", {
      shop_id: shopId,
      name_en,
      unit: "piece",
      sale_price: cost * 2,
    });
    await asAdmin("PATCH", `product_costs?product_id=eq.${product.id}`, {
      cost_price: cost,
    });
  }
  return { shopId, hoda: hoda!, karim: karim! };
}

async function logIn(browser: Browser, { email }: TestUser) {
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

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const title = (page: Page) => page.getByRole("heading", { level: 1 });

async function addProduct(page: Page, name: string) {
  await page.getByLabel(/Find a product/).fill(name.slice(0, 5));
  await page.getByRole("button", { name: new RegExp(name) }).click();
}

test("the owner orders from a supplier, edits it, marks it sent and cancels it", async ({
  browser,
}) => {
  const shop = await makeShop();
  const hoda = await logIn(browser, shop.hoda);
  await hoda.goto("/app/more");
  await hoda.getByRole("main").getByRole("link", { name: "Purchases" }).click();
  await expect(title(hoda)).toHaveText("No purchase orders yet");
  await hoda.getByRole("link", { name: "New purchase order" }).click();

  // Only suppliers can be picked, not a customer with the same name.
  await hoda.getByLabel("Find a supplier by name or phone").fill("nile");
  await expect(hoda.getByRole("button", { name: /Nile Customer/ })).toHaveCount(
    0,
  );
  await hoda.getByRole("button", { name: /Nile Cosmetics/ }).click();

  await addProduct(hoda, "Face cream");
  await addProduct(hoda, "Hair oil");
  // The cost starts at what it costs now.
  await expect(hoda.getByLabel("Cost of Face cream")).toHaveValue("25.00");
  // No cost yet: nothing to start from, so it must be typed.
  await expect(hoda.getByLabel("Cost of Hair oil")).toHaveValue("");
  const total = hoda.getByText(/^Total/).locator("..");
  await hoda.getByLabel("Quantity of Face cream").fill("12");
  await hoda.getByLabel("Quantity of Hair oil").fill("1.5");
  await button(hoda, "Save").click();
  await expect(
    hoda.getByText("Pieces and boxes are whole numbers.").first(),
  ).toBeVisible();
  await hoda.getByLabel("Quantity of Hair oil").fill("10");
  // No total while a line is wrong.
  await expect(total).toContainText("-");
  await hoda.getByLabel("Cost of Hair oil").fill("11.50");
  await expect(total).toContainText("415.00");
  await button(hoda, "Save").click();

  await expect(title(hoda)).toHaveText(/PO-0001\s*Draft/);
  // 12 × 25.00 + 10 × 11.50 = 415.00
  await expect(hoda.getByText("415.00").last()).toBeVisible();
  const poId = hoda.url().split("/").pop()!;
  const lines = rowsOf(
    await asAdmin(
      "GET",
      `purchase_lines?po_id=eq.${poId}&select=qty_ordered,unit_cost&order=position`,
    ),
  );
  expect(lines).toEqual([
    { qty_ordered: 12, unit_cost: 2500 },
    { qty_ordered: 10, unit_cost: 1150 },
  ]);

  await hoda.getByRole("link", { name: "Edit" }).click();
  await hoda.getByRole("button", { name: "Remove Hair oil" }).click();
  await button(hoda, "Save").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Draft/);

  await button(hoda, "Mark sent").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Sent/);
  await expect(button(hoda, "Mark sent")).toHaveCount(0);

  await button(hoda, "Cancel order").click();
  await button(hoda, "Yes, cancel it").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Cancelled/);
  await expect(hoda.getByRole("link", { name: "Edit" })).toHaveCount(0);
  expect(
    rowsOf(
      await asAdmin("GET", `purchase_orders?id=eq.${poId}&select=status,total`),
    ),
  ).toEqual([{ status: "cancelled", total: 30000 }]);

  await hoda.goto("/app/purchases?status=cancelled");
  await expect(
    hoda.getByRole("list", { name: "Purchase orders" }),
  ).toContainText("Nile Cosmetics");
  await hoda.goto("/app/purchases?status=draft");
  await expect(hoda.getByText("No purchase orders here.")).toBeVisible();
});

test("the PDF goes to the supplier on WhatsApp; a cashier can't get it", async ({
  browser,
}) => {
  const shop = await makeShop();
  const hoda = await logIn(browser, shop.hoda);
  await hoda.goto("/app/purchases/new");
  await hoda.getByLabel("Find a supplier by name or phone").fill("nile");
  await hoda.getByRole("button", { name: /Nile Cosmetics/ }).click();
  await addProduct(hoda, "Face cream");
  await hoda.getByLabel("Quantity of Face cream").fill("4");
  await button(hoda, "Save").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Draft/);
  const order = hoda.url();
  const shareLink = hoda.getByRole("link", { name: "Share on WhatsApp" });
  await expect(shareLink).toHaveAttribute("target", "_blank");

  // The supplier's chat, with a link that opens the PDF without an account.
  const res = await hoda.request.get(`${order}/share`, { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  const chat = new URL(res.headers().location);
  expect(chat.origin + chat.pathname).toBe("https://wa.me/201001110001");
  const message = chat.searchParams.get("text")!;
  expect(message).toContain("PO-0001");
  expect(message).toContain("Buy "); // the shop's name
  expect(message).toContain("100.00");
  const opened = await fetch(message.match(/https?:\S+/)![0]);
  expect(opened.status).toBe(200);
  expect(opened.headers.get("content-type")).toBe("application/pdf");
  const doc = await getDocumentProxy(
    new Uint8Array(await opened.arrayBuffer()),
  );
  const text = (await extractText(doc, { mergePages: true })).text;
  expect(text).toContain("PO-0001");
  expect(text).toContain("100.00"); // 4 × 25.00

  const pdf = await hoda.request.get(`${order}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-disposition"]).toContain("PO-0001.pdf");

  await button(hoda, "Mark sent").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Sent/);

  // A cashier: no menu, no pages, no PDF.
  const karim = await logIn(browser, shop.karim);
  await karim.goto("/app/more");
  await expect(karim.getByRole("link", { name: "Purchases" })).toHaveCount(0);
  for (const path of [
    "/app/purchases",
    "/app/purchases/new",
    new URL(order).pathname,
  ]) {
    await karim.goto(path);
    await expect(title(karim), path).toHaveText("Not allowed");
  }
  for (const end of ["pdf", "share"])
    expect(
      (
        await karim.request.get(`${order}/${end}`, { maxRedirects: 0 })
      ).status(),
    ).toBe(404);

  // Cancelled: nothing to send any more.
  await button(hoda, "Cancel order").click();
  await button(hoda, "Yes, cancel it").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Cancelled/);
  await expect(shareLink).toHaveCount(0);
  expect((await hoda.request.get(`${order}/pdf`)).status()).toBe(404);
});

test("Create PO from low stock: one draft per supplier, twice the min stock, the last cost", async ({
  browser,
}) => {
  const shop = await makeShop();
  const hoda = await logIn(browser, shop.hoda);
  const productId = async (name: string) =>
    rowsOf(
      await asAdmin(
        "GET",
        `products?select=id&shop_id=eq.${shop.shopId}&name_en=eq.${encodeURIComponent(name)}`,
      ),
    )[0].id as string;
  const cream = await productId("Face cream");
  const oil = await productId("Hair oil");

  // The default supplier, on the product form: suppliers only.
  await hoda.goto(`/app/products/${cream}/edit`);
  const supplier = hoda.getByLabel("Default supplier");
  await expect(supplier.getByRole("option")).toHaveText([
    "No default supplier",
    "Nile Cosmetics",
  ]);
  await supplier.selectOption({ label: "Nile Cosmetics" });
  await hoda.getByLabel("Minimum stock").fill("3");
  await hoda.getByRole("button", { name: "Save product" }).click();
  await expect(hoda).not.toHaveURL(/\/edit$/);
  await hoda.goto(`/app/products/${cream}/edit`);
  await expect(supplier.locator("option:checked")).toHaveText("Nile Cosmetics");

  // Hair oil: low too, with no supplier. Nothing in stock for either.
  await asAdmin("PATCH", `products?id=eq.${oil}`, { min_stock: 2 });
  for (const id of [cream, oil])
    await asUser(shop.hoda, "POST", "rpc/sync_stock_alert", {
      p_product_id: id,
    });

  await hoda.goto("/app/low-stock");
  const fromNile = hoda.getByRole("link", {
    name: "Order from Nile Cosmetics (1 product)",
  });
  await expect(
    hoda.getByRole("link", {
      name: "Order the ones with no supplier (1 product)",
    }),
  ).toBeVisible();
  await fromNile.click();

  await expect(title(hoda)).toHaveText("New purchase order");
  await expect(hoda.getByText("Nile Cosmetics")).toBeVisible();
  await expect(hoda.getByLabel("Quantity of Face cream")).toHaveValue("6"); // 3 × 2 − 0
  await expect(hoda.getByLabel("Cost of Face cream")).toHaveValue("25.00");
  await expect(hoda.getByLabel("Quantity of Hair oil")).toHaveCount(0);
  await button(hoda, "Save").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Draft/);
  await expect(hoda.getByRole("main")).toContainText("150.00");

  // The ones with no supplier: pick one; no cost yet, so type it.
  await hoda.goto("/app/low-stock");
  await hoda
    .getByRole("link", { name: "Order the ones with no supplier (1 product)" })
    .click();
  await expect(hoda.getByLabel("Quantity of Hair oil")).toHaveValue("4");
  await expect(hoda.getByLabel("Cost of Hair oil")).toHaveValue("");
});

test("receive goods: 6 of 10, then the rest; more than ordered asks and needs a note; low stock closes", async ({
  browser,
}) => {
  const shop = await makeShop();
  const hoda = await logIn(browser, shop.hoda);
  const one = async (path: string) => rowsOf(await asAdmin("GET", path))[0];
  const cream = (
    await one(
      `products?select=id&shop_id=eq.${shop.shopId}&name_en=eq.Face%20cream`,
    )
  ).id as string;
  const nile = (
    await one(`contacts?select=id&shop_id=eq.${shop.shopId}&type=eq.supplier`)
  ).id as string;
  // Face cream is low: nothing in stock, min 3.
  await asAdmin("PATCH", `products?id=eq.${cream}`, { min_stock: 3 });
  await asUser(shop.hoda, "POST", "rpc/sync_stock_alert", {
    p_product_id: cream,
  });
  async function sentOrder(qty: number) {
    const id = crypto.randomUUID();
    for (const [fn, args] of [
      [
        "save_purchase_order",
        {
          p_shop_id: shop.shopId,
          p_id: id,
          p_supplier_id: nile,
          p_expected_date: null,
          p_lines: [{ product_id: cream, qty, unit_cost: 2500 }],
        },
      ],
      ["mark_purchase_order_sent", { p_shop_id: shop.shopId, p_id: id }],
    ] as const) {
      const res = await asUser(shop.hoda, "POST", `rpc/${fn}`, args);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    }
    return `/app/purchases/${id}`;
  }
  const onHand = async () =>
    Number(
      (
        await asUser(shop.hoda, "POST", "rpc/stock_on_hand", {
          p_product_id: cream,
        })
      ).body,
    );
  const receiving = hoda.getByLabel("Receiving now of Face cream");

  // 6 of 10: on hand +6, partly received, the alert closes.
  const order = await sentOrder(10);
  await hoda.goto(order);
  await expect(hoda.getByText("Nothing has arrived yet.")).toBeVisible();
  await hoda.getByRole("link", { name: "Receive goods" }).click();
  await expect(receiving).toHaveValue("10");
  await expect(hoda.getByLabel("Cost of Face cream")).toHaveValue("25.00");
  await receiving.fill("6");
  await button(hoda, "Save delivery").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Partly received/);
  await expect(hoda.getByText("Received 6 / 10")).toBeVisible();
  const history = hoda.getByRole("list", { name: "Receiving history" });
  await expect(history).toContainText("6 pieces × EGP 25.00");
  await expect(history).toContainText("By Hoda Samy");
  expect(await onHand()).toBe(6);
  await hoda.goto("/app/low-stock");
  await expect(hoda.getByRole("link", { name: "Face cream" })).toHaveCount(0);

  // The rest: received, nothing more to receive.
  await hoda.goto(order);
  await hoda.getByRole("link", { name: "Receive goods" }).click();
  await expect(receiving).toHaveValue("4");
  await button(hoda, "Save delivery").click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Received/);
  await expect(hoda.getByRole("link", { name: "Receive goods" })).toHaveCount(
    0,
  );
  expect(await onHand()).toBe(10);

  // More than ordered: a question, then a note.
  const second = await sentOrder(5);
  await hoda.goto(`${second}/receive`);
  await receiving.fill("7");
  await button(hoda, "Save delivery").click();
  await expect(hoda.getByRole("alertdialog")).toContainText(
    "You can receive at most 5 pieces of Face cream",
  );
  // The question gets the focus; "No" goes back to the box to change it.
  await expect(hoda.getByRole("alertdialog")).toBeFocused();
  await button(hoda, "No, change it").click();
  await expect(receiving).toBeFocused();
  await button(hoda, "Save delivery").click();
  await button(hoda, "Yes, receive it").click();
  // "Yes": then the note, with its own error on it.
  const noteBox = hoda.getByLabel("Note");
  await expect(noteBox).toBeFocused();
  await expect(noteBox).toHaveAttribute("aria-invalid", "true");
  await expect(
    hoda.getByText("More than ordered arrived: write why in the note."),
  ).toBeVisible();
  expect(await onHand()).toBe(10);
  await hoda.getByLabel("Note").fill("Two free boxes");
  await button(hoda, "Save delivery").click();
  await expect(title(hoda)).toHaveText(/PO-0002\s*Received/);
  await expect(
    hoda.getByRole("list", { name: "Receiving history" }),
  ).toContainText("Two free boxes");
  expect(await onHand()).toBe(17);

  // A cashier can't receive.
  const karim = await logIn(browser, shop.karim);
  await karim.goto(`${second}/receive`);
  await expect(title(karim)).toHaveText("Not allowed");
});

test("weighted average cost: 10 at 50 + 10 at 60 = 55, shown in the product's cost history with its order", async ({
  browser,
}) => {
  const shop = await makeShop();
  const one = async (path: string) => rowsOf(await asAdmin("GET", path))[0];
  const cream = (
    await one(
      `products?select=id&shop_id=eq.${shop.shopId}&name_en=eq.Face%20cream`,
    )
  ).id as string;
  const nile = (
    await one(`contacts?select=id&shop_id=eq.${shop.shopId}&type=eq.supplier`)
  ).id as string;
  // 10 on hand at 50.00.
  await asAdmin("PATCH", `product_costs?product_id=eq.${cream}`, {
    cost_price: 5000,
  });
  await asAdmin("POST", "stock_movements", {
    shop_id: shop.shopId,
    product_id: cream,
    qty: 10,
    type: "opening",
  });
  const po = crypto.randomUUID();
  const lines = [{ product_id: cream, qty: 10, unit_cost: 6000 }];
  for (const [fn, args] of [
    [
      "save_purchase_order",
      {
        p_shop_id: shop.shopId,
        p_id: po,
        p_supplier_id: nile,
        p_expected_date: null,
        p_lines: lines,
      },
    ],
    ["mark_purchase_order_sent", { p_shop_id: shop.shopId, p_id: po }],
    [
      "receive_purchase_order",
      {
        p_shop_id: shop.shopId,
        p_id: crypto.randomUUID(),
        p_po_id: po,
        p_lines: lines,
      },
    ],
  ] as const) {
    const res = await asUser(shop.hoda, "POST", `rpc/${fn}`, args);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  }

  const hoda = await logIn(browser, shop.hoda);
  await hoda.goto(`/app/products/${cream}`);
  const history = hoda.getByRole("list", { name: "Cost history" });
  const latest = history.getByRole("listitem").first();
  await expect(latest).toContainText("EGP 50.00 → EGP 55.00");
  await expect(latest).toContainText("By Hoda Samy");
  await latest.getByRole("link", { name: "PO-0001" }).click();
  await expect(title(hoda)).toHaveText(/PO-0001\s*Received/);

  // Costs are not a cashier's (T-INV-8).
  const karim = await logIn(browser, shop.karim);
  await karim.goto(`/app/products/${cream}`);
  await expect(
    karim.getByRole("heading", { name: "Cost history" }),
  ).toHaveCount(0);
});
