import { expect, test } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";

import { addCashier, logIn, newShop, sell } from "./shop-fixtures";

// T-REP-4 (#43): the sales report and its exports. The owner sells 3 Tea
// (300.00), a cashier 1 (100.00); each costs 60.00. Needs local Supabase.

async function setUp() {
  const shop = await newShop([{ name: "Tea", price: 10000, cost: 6000 }]);
  const cashier = await addCashier(shop);
  await sell(shop.owner, shop.shopId, shop.ids[0], 3, 30000);
  await sell(cashier, shop.shopId, shop.ids[0], 1, 10000);
  return { shop, cashier };
}

test("the owner's report by product, as CSV (Arabic, for Excel) and PDF", async ({
  page,
}) => {
  const { shop } = await setUp();
  await logIn(page, shop.owner.email!);
  await page.goto("/app/reports");
  await page.getByLabel("Group by").selectOption("product");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/group=product/);

  const table = page.getByRole("table", { name: "Sales report" });
  const tea = table.getByRole("row").filter({ hasText: "Tea" });
  await expect(tea).toContainText("EGP 400.00");
  await expect(tea).toContainText("EGP 160.00"); // profit 400 - 240
  await expect(table.getByRole("row").last()).toContainText("Total");

  // The CSV in Arabic: a BOM first, the product's Arabic name, plain numbers.
  const csvLink = page.getByRole("link", { name: "Export CSV (Excel)" });
  const csvUrl = (await csvLink.getAttribute("href"))!;
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "ar", url: "http://localhost:3000" },
    ]);
  const csv = await page.request.get(csvUrl);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(csv.headers()["content-disposition"]).toContain(".csv");
  const bytes = await csv.body();
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the BOM
  const text = new TextDecoder().decode(bytes); // (drops the BOM)
  expect(text).toContain("المنتج,المبيعات (EGP)");
  expect(text).toContain("Tea ع,400.00,240.00,160.00,40.00,2");

  // The PDF: the shop's name and the dates.
  const pdfUrl = (await page
    .getByRole("link", { name: "Export PDF" })
    .getAttribute("href"))!;
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: "en", url: "http://localhost:3000" },
    ]);
  const pdf = await page.request.get(pdfUrl);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  const doc = await getDocumentProxy(new Uint8Array(await pdf.body()));
  const words = (await extractText(doc, { mergePages: true })).text;
  expect(words).toContain(`Dashboard ${shop.id}`);
  expect(words).toContain("Sales report");
  expect(words).toContain(new URL(pdfUrl, "http://x").searchParams.get("to")!);
  expect(words).toContain("400.00");
});

test("a cashier's report and export hold only their own sales", async ({
  page,
}) => {
  const { cashier } = await setUp();
  await logIn(page, cashier.email!);
  await page.goto("/app/reports");
  await expect(page.getByText("Only your own sales.")).toBeVisible();
  const table = page.getByRole("table", { name: "Sales report" });
  await expect(table.getByRole("row").last()).toContainText("EGP 100.00");
  await expect(table).not.toContainText("400.00");
  await expect(table).not.toContainText("Profit");

  const csv = await page.request.get("/app/reports/csv?group=seller");
  const lines = new TextDecoder().decode(await csv.body()).split("\r\n");
  expect(lines[0]).toBe("Seller,Sales (EGP),Invoices");
  expect(lines.slice(1, -1)).toHaveLength(2); // the cashier, then the total
  expect(lines.at(-2)).toBe("Total,100.00,1");

  const pdf = await page.request.get("/app/reports/pdf");
  const doc = await getDocumentProxy(new Uint8Array(await pdf.body()));
  const words = (await extractText(doc, { mergePages: true })).text;
  expect(words).toContain("100.00");
  expect(words).not.toContain("400.00");
  expect(words).not.toContain("Profit");
});
