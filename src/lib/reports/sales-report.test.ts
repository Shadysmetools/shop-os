import { createTranslator } from "next-intl";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";

import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import type { SummaryRow } from "./reports-repository";
import {
  reportQuery,
  salesReportCsv,
  type ReportsTranslator,
  type SalesReport,
} from "./sales-report";
import { renderSalesReportPdf } from "./sales-report-pdf";

// T-REP-4: the sales report's query, its CSV for Excel and its PDF.

const t = (locale: "ar" | "en"): ReportsTranslator =>
  createTranslator({
    locale,
    messages: locale === "ar" ? ar : en,
    namespace: "Reports",
  }) as ReportsTranslator;

const row = (over: Partial<SummaryRow>): SummaryRow => ({
  key: null,
  label: null,
  labelAr: null,
  sales: 0,
  cost: 0,
  profit: 0,
  marginPct: null,
  invoices: 0,
  ...over,
});

const byProduct: SalesReport = {
  from: "2026-11-01",
  to: "2026-11-30",
  groupBy: "product",
  rows: [
    row({
      key: "p1",
      label: "Phone case",
      labelAr: "جراب موبايل",
      sales: 60000,
      cost: 33000,
      profit: 27000,
      marginPct: 45,
      invoices: 3,
    }),
    // A name a customer could have typed: a comma, quotes, and an Excel formula.
    row({
      key: "p2",
      label: '=HYPERLINK("x"), "big"',
      labelAr: null,
      sales: -13333,
      cost: -6000,
      profit: -7333,
      marginPct: null,
      invoices: 0,
    }),
  ],
  total: row({
    key: "total",
    sales: 46667,
    cost: 27000,
    profit: 19667,
    marginPct: 42.14,
    invoices: 3,
  }),
};

describe("reportQuery", () => {
  it("this month up to today, by day, when nothing is asked", () => {
    expect(reportQuery({}, "2026-11-17")).toEqual({
      from: "2026-11-01",
      to: "2026-11-17",
      groupBy: "day",
    });
  });

  it("takes a range and a grouping", () => {
    expect(
      reportQuery(
        { from: "2026-10-01", to: "2026-10-31", group: "category" },
        "2026-11-17",
      ),
    ).toEqual({ from: "2026-10-01", to: "2026-10-31", groupBy: "category" });
  });

  it("anything wrong falls back: a bad date, a range backwards, an unknown group", () => {
    const fallback = { from: "2026-11-01", to: "2026-11-17" };
    expect(reportQuery({ from: "2026-02-30" }, "2026-11-17")).toMatchObject(
      fallback,
    );
    expect(
      reportQuery({ from: "2026-11-10", to: "2026-11-01" }, "2026-11-17"),
    ).toMatchObject(fallback);
    expect(reportQuery({ from: "yesterday" }, "2026-11-17")).toMatchObject(
      fallback,
    );
    // Days that don't exist: no crash, the default range.
    for (const day of [
      "2026-13-01",
      "2026-00-10",
      "2026-01-00",
      "2026-02-32",
      "0000-01-01",
    ])
      expect(
        reportQuery({ from: day, to: "2026-11-17" }, "2026-11-17"),
        day,
      ).toMatchObject(fallback);
    expect(reportQuery({ group: "total" }, "2026-11-17").groupBy).toBe("day");
    expect(
      reportQuery({ group: ["day", "seller"] }, "2026-11-17").groupBy,
    ).toBe("day");
  });
});

describe("salesReportCsv", () => {
  it("starts with a BOM, so Excel reads the Arabic", () => {
    const csv = salesReportCsv(byProduct, {
      locale: "ar",
      currency: "EGP",
      t: t("ar"),
    });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const [header, first] = csv.slice(1).split("\r\n");
    expect(header).toBe(
      "المنتج,المبيعات (EGP),التكلفة (EGP),المكسب (EGP),نسبة المكسب %,الفواتير",
    );
    expect(first).toBe("جراب موبايل,600.00,330.00,270.00,45.00,3");
  });

  it("plain numbers Excel can add up; a typed name can't run a formula", () => {
    const lines = salesReportCsv(byProduct, {
      locale: "en",
      currency: "EGP",
      t: t("en"),
    })
      .slice(1)
      .split("\r\n");
    expect(lines).toEqual([
      "Product,Sales (EGP),Cost (EGP),Profit (EGP),Margin %,Invoices",
      "Phone case,600.00,330.00,270.00,45.00,3",
      `"'=HYPERLINK(""x""), ""big""",-133.33,-60.00,-73.33,,0`,
      "Total,466.67,270.00,196.67,42.14,3",
      "",
    ]);
  });

  it("quotes a name with ; or a tab, so Excel's other separators can't split it", () => {
    const report: SalesReport = {
      ...byProduct,
      rows: [
        row({
          key: "p3",
          label: "x;=1+1",
          sales: 100,
          cost: 0,
          profit: 100,
          invoices: 1,
        }),
        row({
          key: "p4",
          label: "a\tb",
          sales: 100,
          cost: 0,
          profit: 100,
          invoices: 1,
        }),
      ],
    };
    const lines = salesReportCsv(report, {
      locale: "en",
      currency: "EGP",
      t: t("en"),
    }).split("\r\n");
    expect(lines[1].startsWith('"x;=1+1",')).toBe(true);
    expect(lines[2].startsWith('"a\tb",')).toBe(true);
  });

  it("a cashier's: no cost or profit columns", () => {
    const mine: SalesReport = {
      ...byProduct,
      groupBy: "day",
      rows: [
        row({
          key: "2026-11-03",
          sales: 10000,
          cost: null,
          profit: null,
          invoices: 1,
        }),
      ],
      total: row({
        key: "total",
        sales: 10000,
        cost: null,
        profit: null,
        invoices: 1,
      }),
    };
    expect(
      salesReportCsv(mine, { locale: "en", currency: "KWD", t: t("en") })
        .slice(1)
        .split("\r\n"),
    ).toEqual([
      "Day,Sales (KWD),Invoices",
      "2026-11-03,10.000,1",
      "Total,10.000,1",
      "",
    ]);
  });
});

describe("renderSalesReportPdf", () => {
  const shop = {
    name: "محل أحمد للموبايلات",
    currency: "EGP",
    phone: "+201001112223",
    address: null,
  };
  const textOf = async (locale: "ar" | "en") => {
    const pdf = await renderSalesReportPdf({
      report: byProduct,
      shop,
      logo: null,
      locale,
      t: t(locale),
    });
    const doc = await getDocumentProxy(new Uint8Array(pdf));
    const { text } = await extractText(doc, { mergePages: true });
    // Without the direction marks, and one space between words.
    return text
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/\s+/g, " ");
  };

  it("the shop, the range, the rows and the total, in English", async () => {
    const text = await textOf("en");
    expect(text).toContain("Sales report");
    expect(text).toContain("2026-11-01 – 2026-11-30");
    expect(text).toContain("Phone case");
    expect(text).toContain("EGP 600.00");
    expect(text).toContain("EGP 466.67");
  });

  it("in Arabic: the words are whole", async () => {
    const text = await textOf("ar");
    for (const part of [
      "تقرير",
      "أحمد",
      "2026-11-01",
      "جراب موبايل",
      "600.00",
      "466.67",
    ])
      expect(text, part).toContain(part);
  });
});
