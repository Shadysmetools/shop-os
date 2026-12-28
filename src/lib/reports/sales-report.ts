import { moneyDecimals, plainMoney } from "@/lib/pricing";

import { addDays } from "./report-dates";
import type { ReportGroup, SummaryRow } from "./reports-repository";

// T-REP-4: the sales report (PRD 06 REP-4): what the page asks for, how each
// row is named, and the CSV for the accountant. The numbers come from
// report_sales_summary, so they equal the dashboard.

export const reportGroupsOnScreen = [
  "day",
  "product",
  "category",
  "seller",
] as const satisfies readonly ReportGroup[];
export type ScreenGroup = (typeof reportGroupsOnScreen)[number];

export type SalesReport = {
  from: string;
  to: string;
  groupBy: ScreenGroup;
  rows: SummaryRow[];
  /** The whole range in one row (from the database, not added up here). */
  total: SummaryRow;
};

/** Texts under Reports in messages/*.json. */
export type ReportsTranslator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

type Param = string | string[] | undefined;
const one = (value: Param) => (typeof value === "string" ? value : undefined);
const isDay = (value: string | undefined): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value; // 2026-02-30 is not a day

/**
 * The page's ?from=&to=&group=. Days in the shop's time zone (`today` is
 * today there). Anything wrong falls back: this month up to today, by day.
 */
export function reportQuery(
  params: { from?: Param; to?: Param; group?: Param },
  today: string,
): { from: string; to: string; groupBy: ScreenGroup } {
  const from = one(params.from);
  const to = one(params.to);
  const group = one(params.group);
  const range =
    isDay(from) && isDay(to) && from <= to
      ? { from, to }
      : { from: `${today.slice(0, 8)}01`, to: today };
  const groupBy = reportGroupsOnScreen.find((g) => g === group) ?? "day";
  return { ...range, groupBy };
}

/** A row's name: the day, the product (in the language on screen), the
 *  category or the seller. */
export function rowLabel(
  row: SummaryRow,
  groupBy: ScreenGroup,
  locale: "ar" | "en",
  t: ReportsTranslator,
): string {
  if (groupBy === "day") return row.key ?? "";
  const name = locale === "ar" ? row.labelAr : row.label;
  if (name) return name;
  return t(groupBy === "category" ? "noCategory" : "noName");
}

// One CSV cell. Quotes when needed (RFC 4180). A name someone typed that
// starts like a formula (= + - @) gets a ' in front, or Excel would run it.
function cell(value: string, typed = false): string {
  const safe = typed && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * The report as a CSV file for Excel: a UTF-8 BOM first (or Excel shows the
 * Arabic as nonsense), Windows line ends, amounts as plain numbers in the
 * shop's currency. Cost and profit only when there are any (not a cashier's).
 */
export function salesReportCsv(
  report: SalesReport,
  {
    locale,
    currency,
    t,
  }: { locale: "ar" | "en"; currency: string; t: ReportsTranslator },
): string {
  const decimals = moneyDecimals(currency);
  const money = (minor: number) => plainMoney(minor, decimals);
  const withCost = report.total.cost !== null;
  const header = [
    t(`groups.${report.groupBy}`),
    t("columns.salesIn", { currency }),
    ...(withCost
      ? [
          t("columns.costIn", { currency }),
          t("columns.profitIn", { currency }),
          t("columns.marginPct"),
        ]
      : []),
    t("columns.invoices"),
  ];
  const line = (label: string, row: SummaryRow, typed: boolean) =>
    [
      cell(label, typed),
      money(row.sales),
      ...(withCost
        ? [
            money(row.cost ?? 0),
            money(row.profit ?? 0),
            row.marginPct === null ? "" : row.marginPct.toFixed(2),
          ]
        : []),
      String(row.invoices),
    ].join(",");
  return (
    "\uFEFF" +
    [
      header.map((h) => cell(h)).join(","),
      ...report.rows.map((row) =>
        line(rowLabel(row, report.groupBy, locale, t), row, true),
      ),
      line(t("total"), report.total, false),
      "",
    ].join("\r\n")
  );
}
