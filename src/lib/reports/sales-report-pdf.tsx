import {
  Document,
  Page,
  renderToBuffer,
  Text,
  View,
} from "@react-pdf/renderer";

import {
  across,
  css,
  endOf,
  ShopHeader,
  Typed,
  Words,
} from "@/lib/invoice-pdf/pdf-parts";
import { formatMoney, formatPercent } from "@/lib/format-money";

import {
  rowLabel,
  type ReportsTranslator,
  type SalesReport,
} from "./sales-report";

// T-REP-4: the sales report as an A4 PDF for the accountant: the shop, the
// date range and the table, in Arabic (from the right) or English. Made of
// the invoice's parts (src/lib/invoice-pdf/pdf-parts.tsx).

export type SalesReportPdfInput = {
  report: SalesReport;
  shop: {
    name: string;
    currency: string;
    phone: string | null;
    address: string | null;
  };
  logo: Buffer | null; // from logoForPdf
  locale: "ar" | "en";
  t: ReportsTranslator;
};

function SalesReportDocument({
  report,
  shop,
  logo,
  locale,
  t,
}: SalesReportPdfInput) {
  const rtl = locale === "ar";
  const row = across(rtl);
  const end = endOf(rtl);
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);
  const withCost = report.total.cost !== null;
  const width = withCost
    ? { label: "30%", num: "15%", small: "10%" }
    : { label: "50%", num: "30%", small: "20%" };
  const range = `${report.from} – ${report.to}`;
  const numbers = (r: SalesReport["total"]) =>
    [
      money(r.sales),
      ...(withCost
        ? [
            money(r.cost ?? 0),
            money(r.profit ?? 0),
            r.marginPct === null ? "-" : formatPercent(r.marginPct),
          ]
        : []),
    ].map((value, i) => (
      <Words
        key={i}
        rtl={rtl}
        align={end}
        style={{ width: i === 3 ? width.small : width.num }}
      >
        {value}
      </Words>
    ));

  return (
    <Document title={t("title")} author={shop.name} language={locale}>
      <Page size="A4" style={css.page}>
        <ShopHeader
          rtl={rtl}
          shop={shop}
          logo={logo}
          title={t("title")}
          date={range}
        />
        <Words rtl={rtl} style={[css.small, { marginBottom: 8 }]}>
          {t("byGroup", { group: t(`groups.${report.groupBy}`) })}
        </Words>

        {/* On every page. */}
        <View
          fixed
          style={[row, css.row, css.bold, { borderBottomColor: "#1f2937" }]}
        >
          <Words rtl={rtl} style={{ width: width.label }}>
            {t(`groups.${report.groupBy}`)}
          </Words>
          {[
            "columns.sales",
            ...(withCost
              ? ["columns.cost", "columns.profit", "columns.margin"]
              : []),
          ].map((key, i) => (
            <Words
              key={key}
              rtl={rtl}
              align={end}
              style={{ width: i === 3 ? width.small : width.num }}
            >
              {t(key)}
            </Words>
          ))}
          <Words rtl={rtl} align={end} style={{ width: width.small }}>
            {t("columns.invoices")}
          </Words>
        </View>
        {report.rows.map((r) => (
          <View
            key={r.key ?? r.label ?? "none"}
            wrap={false}
            style={[row, css.row]}
          >
            <View style={{ width: width.label }}>
              <Typed rtl={rtl}>{rowLabel(r, report.groupBy, locale, t)}</Typed>
            </View>
            {numbers(r)}
            <Words rtl={rtl} align={end} style={{ width: width.small }}>
              {String(r.invoices)}
            </Words>
          </View>
        ))}
        <View wrap={false} style={[row, css.row, css.bold]}>
          <Words rtl={rtl} style={{ width: width.label }}>
            {t("total")}
          </Words>
          {numbers(report.total)}
          <Words rtl={rtl} align={end} style={{ width: width.small }}>
            {String(report.total.invoices)}
          </Words>
        </View>
        <Text
          fixed
          style={css.footer}
          render={({ pageNumber, totalPages }) =>
            totalPages > 1 ? `${pageNumber} / ${totalPages}` : ""
          }
        />
      </Page>
    </Document>
  );
}

export function renderSalesReportPdf(
  input: SalesReportPdfInput,
): Promise<Buffer> {
  return renderToBuffer(SalesReportDocument(input));
}
