import { createTranslator } from "next-intl";
import sharp from "sharp";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";

import type { SalesTranslator } from "@/lib/sales/payment-rows";
import type { SalesDocument, SalesLine } from "@/lib/sales/sales-repository";

import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import { renderInvoicePdf } from "./invoice-pdf";
import { logoForPdf } from "./logo";

// T-SAL-7 (#33): what the customer reads in the PDF.

const line = (over: Partial<SalesLine> = {}): SalesLine => ({
  productId: crypto.randomUUID(),
  nameAr: "كابل شاحن سريع",
  nameEn: "Fast charging cable",
  unit: "piece",
  qty: 2,
  unitPrice: 15000,
  discountPct: 0,
  lineTotal: 30000,
  ...over,
});

const sale: SalesDocument = {
  id: "5a000000-0000-4000-8000-000000000001",
  type: "invoice",
  number: "INV-0042",
  status: "posted",
  contactId: null,
  contactName: "أستاذ محمود عبد الله",
  sellerName: null,
  createdAt: "2026-12-15T10:30:00Z",
  discountPct: 10,
  total: 72000,
  approval: null,
  lines: [
    line(),
    line({
      nameAr: "سماعة Samsung Galaxy",
      nameEn: null,
      qty: 1,
      unitPrice: 100000,
      discountPct: 50,
      lineTotal: 50000,
    }),
  ],
  payments: [
    {
      id: "p1",
      direction: "in",
      method: "cash",
      amount: 50000,
      received: 60000,
      createdAt: "2026-12-15T10:30:00Z",
    },
  ],
  returns: [],
  related: [],
};

const shop = {
  name: "محل أحمد للموبايلات والإكسسوارات",
  currency: "EGP",
  phone: "+201001234567",
  address: "15 شارع الهرم، الجيزة",
};

const render = (
  locale: "ar" | "en",
  over: Partial<SalesDocument> = {},
  logo: Awaited<ReturnType<typeof logoForPdf>> = null,
) =>
  renderInvoicePdf({
    sale: { ...sale, ...over },
    shop,
    logo,
    locale,
    t: createTranslator({
      locale,
      messages: locale === "ar" ? ar : en,
      namespace: "Sales",
    }) as unknown as SalesTranslator,
  });

async function read(pdf: Uint8Array) {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text, totalPages } = await extractText(doc, { mergePages: true });
  // Invisible direction marks are not what a person reads.
  const clean = text.replace(/[‎‏‪-‮⁦-⁩]/g, "");
  // It also reads the joined "لا" as "ال": the words checked below have none.
  return { text: clean.replace(/\s+/g, " "), pages: totalPages, doc };
}

describe("the invoice PDF", () => {
  it("in Arabic: the words are whole, with every number", async () => {
    const { text, pages } = await read(await render("ar"));
    expect(pages).toBe(1);
    expect(text).toMatchSnapshot();
    for (const part of [
      "محل أحمد",
      "فاتورة",
      "INV-0042",
      "أستاذ محمود",
      "كابل شاحن",
      "720.00",
      "شكرا لزيارتكم",
    ])
      expect(text).toContain(part);
  });

  it("in English", async () => {
    const { text } = await read(await render("en"));
    expect(text).toMatchSnapshot();
    expect(text).toContain("Invoice INV-0042");
    expect(text).toContain("Thank you for your visit");
  });

  it("reads from the right in Arabic: the product right of its total", async () => {
    const xOf = async (locale: "ar" | "en", word: string) => {
      const { doc } = await read(await render(locale));
      const { items } = await (await doc.getPage(1)).getTextContent();
      const found = items.find((i) => "str" in i && i.str.includes(word));
      return (found as { transform: number[] }).transform[4];
    };
    expect(await xOf("ar", "كابل")).toBeGreaterThan(await xOf("ar", "300.00"));
    expect(await xOf("en", "Fast")).toBeLessThan(await xOf("en", "300.00"));
  });

  it("goes on over more pages, with the last product and the total", async () => {
    const lines = Array.from({ length: 200 }, (_, i) =>
      line({ nameAr: `منتج ${i + 1}` }),
    );
    const { text, pages } = await read(await render("ar", { lines }));
    expect(pages).toBeGreaterThan(3);
    expect(text).toContain("منتج 200");
    expect(text).toContain("720.00");
  });

  it("survives names the font doesn't have, and one endless word", async () => {
    const lines = [
      line({ nameAr: "شاحن 🔌 中文" }),
      line({ nameAr: "A".repeat(200) }),
      line({ nameAr: "ش".repeat(200) }),
    ];
    const { text } = await read(await render("ar", { lines }));
    expect(text).toMatch(/شاحن ?2 قطعة/);
    expect(text).toContain("720.00");
  });

  it("shows what came back and what is left to pay", async () => {
    const { text } = await read(
      await render("en", {
        returns: [
          {
            id: "r1",
            reason: "faulty",
            amount: 10000,
            refund: 0,
            refundMethod: null,
            createdAt: "2026-12-16T10:30:00Z",
            lines: [],
          },
        ],
      }),
    );
    expect(text).toContain("Returned -EGP 100.00");
    expect(text).toContain("On account EGP 120.00");
  });
});

describe("the logo", () => {
  const picture = (format: "png" | "jpeg" | "webp", size = 900) =>
    sharp({
      create: { width: size, height: size / 2, channels: 3, background: "red" },
    })
      .toFormat(format)
      .toBuffer();

  it.each(["png", "jpeg", "webp"] as const)("%s is in the PDF", async (f) => {
    const logo = await logoForPdf(await picture(f));
    expect(logo).not.toBeNull();
    const plain = (await render("ar")).toString("latin1");
    const withLogo = (await render("ar", {}, logo)).toString("latin1");
    expect(plain).not.toContain("/Subtype /Image");
    expect(withLogo).toContain("/Subtype /Image");
  });

  it("is made small enough to send", async () => {
    const logo = await logoForPdf(await picture("png", 4000));
    const { width, height } = await sharp(logo!).metadata();
    expect([width, height]).toEqual([400, 200]);
  });

  it("a broken file is left out, not an error", async () => {
    expect(await logoForPdf(Buffer.from("not a picture"))).toBeNull();
  });
});
