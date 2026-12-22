import {
  Document,
  Page,
  renderToBuffer,
  Text,
  View,
} from "@react-pdf/renderer";

import { formatMoney, formatPercent } from "@/lib/format-money";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import { documentTotal } from "@/lib/pricing";
import { paymentRows, type SalesTranslator } from "@/lib/sales/payment-rows";
import { productName } from "@/lib/sales/product-name";
import type { SalesDocument } from "@/lib/sales/sales-repository";

import {
  across,
  Amount,
  css,
  endOf,
  ShopHeader,
  Typed,
  Words,
} from "./pdf-parts";

// T-SAL-7: an invoice as an A4 PDF, in Arabic (from the right) or English.
// The parts it is made of are in pdf-parts.tsx.

export type InvoicePdfInput = {
  sale: SalesDocument;
  shop: {
    name: string;
    currency: string;
    phone: string | null;
    address: string | null;
  };
  logo: Buffer | null; // from logoForPdf
  locale: "ar" | "en";
  t: SalesTranslator;
};

function InvoiceDocument({ sale, shop, logo, locale, t }: InvoicePdfInput) {
  const rtl = locale === "ar";
  const row = across(rtl);
  const end = endOf(rtl);
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);

  const withDiscounts = sale.lines.some((line) => line.discountPct > 0);
  const width = withDiscounts
    ? { name: "40%", qty: "15%", price: "18%", off: "9%", total: "18%" }
    : { name: "45%", qty: "17%", price: "19%", off: "0%", total: "19%" };
  const before = documentTotal(sale.lines);

  return (
    <Document title={sale.number} author={shop.name} language={locale}>
      <Page size="A4" style={css.page}>
        <ShopHeader
          rtl={rtl}
          shop={shop}
          logo={logo}
          title={`${t("types.invoice")} ${sale.number}`}
          date={formatDateTime(sale.createdAt, locale)}
        />

        {sale.contactName && (
          <View style={{ marginBottom: 16 }}>
            <Words rtl={rtl} style={css.small}>
              {t("detail.customer")}
            </Words>
            <Typed rtl={rtl} style={css.bold}>
              {sale.contactName}
            </Typed>
          </View>
        )}

        {/* On every page. */}
        <View
          fixed
          style={[row, css.row, css.bold, { borderBottomColor: "#1f2937" }]}
        >
          <Words rtl={rtl} style={{ width: width.name }}>
            {t("pdf.product")}
          </Words>
          <Words rtl={rtl} align={end} style={{ width: width.qty }}>
            {t("form.qty")}
          </Words>
          <Words rtl={rtl} align={end} style={{ width: width.price }}>
            {t("pdf.price")}
          </Words>
          {withDiscounts && (
            <Words rtl={rtl} align={end} style={{ width: width.off }}>
              {t("discount.add")}
            </Words>
          )}
          <Words rtl={rtl} align={end} style={{ width: width.total }}>
            {t("detail.total")}
          </Words>
        </View>
        {sale.lines.map((line) => (
          <View key={line.productId} wrap={false} style={[row, css.row]}>
            <View style={{ width: width.name }}>
              <Typed rtl={rtl}>{productName(line, locale)}</Typed>
            </View>
            <Words rtl={rtl} align={end} style={{ width: width.qty }}>
              {`${formatQty(line.qty, locale, false)} ${t(`units.${line.unit}`)}`}
            </Words>
            <Words rtl={rtl} align={end} style={{ width: width.price }}>
              {money(line.unitPrice)}
            </Words>
            {withDiscounts && (
              <Words rtl={rtl} align={end} style={{ width: width.off }}>
                {line.discountPct > 0 ? formatPercent(line.discountPct) : ""}
              </Words>
            )}
            <Words rtl={rtl} align={end} style={{ width: width.total }}>
              {money(line.lineTotal)}
            </Words>
          </View>
        ))}

        <View
          wrap={false}
          style={[row, { justifyContent: "flex-end", marginTop: 12 }]}
        >
          <View style={{ width: "50%" }}>
            {sale.discountPct > 0 && (
              <>
                <Amount
                  rtl={rtl}
                  label={t("detail.lines")}
                  value={money(before)}
                />
                <Amount
                  rtl={rtl}
                  label={t("discount.off", {
                    percent: formatPercent(sale.discountPct),
                  })}
                  value={money(sale.total - before)}
                />
              </>
            )}
            <Amount
              rtl={rtl}
              style={css.total}
              label={t("detail.total")}
              value={money(sale.total)}
            />
            {paymentRows(sale, t).map(({ key, label, amount }) => (
              <Amount rtl={rtl} key={key} label={label} value={money(amount)} />
            ))}
          </View>
        </View>

        <Words
          rtl={rtl}
          align="center"
          style={{ marginTop: 28, fontWeight: 700 }}
        >
          {t("quick.thanks")}
        </Words>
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

export function renderInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  return renderToBuffer(InvoiceDocument(input));
}
