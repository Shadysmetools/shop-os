import { createTranslator } from "next-intl";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";

import type { PurchaseOrder } from "@/lib/purchasing/purchase-repository";

import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import {
  renderPurchaseOrderPdf,
  type PurchasesTranslator,
} from "./purchase-order-pdf";

// T-PUR-1: what the supplier reads in the purchase order PDF.

const order: PurchaseOrder = {
  id: "5a000000-0000-4000-8000-000000000009",
  number: "PO-0007",
  status: "sent",
  supplierId: "5a000000-0000-4000-8000-000000000010",
  supplierName: "شركة النيل لمستحضرات التجميل",
  supplierPhone: "+201001112223",
  expectedDate: "2027-01-10",
  total: 41500,
  createdAt: "2026-12-22T10:30:00Z",
  createdByName: "Hoda Samy",
  receipts: [],
  lines: [
    {
      productId: "p1",
      nameAr: "كريم وش",
      nameEn: "Face cream",
      unit: "piece",
      qty: 12,
      qtyReceived: 0,
      unitCost: 2500,
      lineTotal: 30000,
    },
    {
      productId: "p2",
      nameAr: null,
      nameEn: "Hair oil",
      unit: "liter",
      qty: 2.5,
      qtyReceived: 0,
      unitCost: 4600,
      lineTotal: 11500,
    },
  ],
};
const shop = {
  name: "محل منى للتجميل",
  currency: "EGP",
  phone: "+201005556667",
  address: "شارع التحرير، الدقي",
};

const render = (locale: "ar" | "en") =>
  renderPurchaseOrderPdf({
    order,
    shop,
    logo: null,
    locale,
    t: createTranslator({
      locale,
      messages: locale === "ar" ? ar : en,
      namespace: "Purchases",
    }) as unknown as PurchasesTranslator,
  });

async function read(pdf: Uint8Array) {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text, totalPages } = await extractText(doc, { mergePages: true });
  const clean = text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  return { text: clean.replace(/\s+/g, " "), pages: totalPages };
}

describe("the purchase order PDF", () => {
  it("in English: the shop, the supplier, every line and the total", async () => {
    const { text, pages } = await read(await render("en"));
    expect(pages).toBe(1);
    for (const part of [
      "Purchase order PO-0007",
      "Supplier",
      "Expected on",
      "Jan 10, 2027",
      "Face cream",
      "12 pieces",
      "25.00",
      "300.00",
      "Hair oil",
      "2.5 liters",
      "46.00",
      "115.00",
      "415.00",
    ])
      expect(text, part).toContain(part);
  });

  it("in Arabic: the words are whole", async () => {
    const { text } = await read(await render("ar"));
    // The reader swaps some joined letters (شراء, شركة): words without them.
    for (const part of [
      "أمر",
      "PO-0007",
      "المورد",
      "النيل",
      "كريم وش",
      "12 قطعة",
      "415.00",
    ])
      expect(text, part).toContain(part);
  });
});
