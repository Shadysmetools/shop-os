import {
  Document,
  Page,
  renderToBuffer,
  Text,
  View,
} from "@react-pdf/renderer";

import { formatMoney } from "@/lib/format-money";
import { formatDate, formatDateTime, formatQty } from "@/lib/format-stock";
import type { PurchaseOrder } from "@/lib/purchasing/purchase-repository";
import { productName } from "@/lib/sales/product-name";

import {
  across,
  Amount,
  css,
  endOf,
  ShopHeader,
  Typed,
  Words,
} from "./pdf-parts";

// T-PUR-1: a purchase order as an A4 PDF, for the supplier, in Arabic (from
// the right) or English. Made of the same parts as the invoice
// (pdf-parts.tsx). It shows cost prices: only owners and managers make it.

/** Texts under Purchases in messages/*.json. */
export type PurchasesTranslator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

export type PurchaseOrderPdfInput = {
  order: PurchaseOrder;
  shop: {
    name: string;
    currency: string;
    phone: string | null;
    address: string | null;
  };
  logo: Buffer | null; // from logoForPdf
  locale: "ar" | "en";
  t: PurchasesTranslator;
};

const width = { name: "45%", qty: "17%", cost: "19%", total: "19%" };

function PurchaseOrderDocument({
  order,
  shop,
  logo,
  locale,
  t,
}: PurchaseOrderPdfInput) {
  const rtl = locale === "ar";
  const row = across(rtl);
  const end = endOf(rtl);
  const money = (amount: number) => formatMoney(amount, shop.currency, locale);

  return (
    <Document title={order.number} author={shop.name} language={locale}>
      <Page size="A4" style={css.page}>
        <ShopHeader
          rtl={rtl}
          shop={shop}
          logo={logo}
          title={`${t("detail.type")} ${order.number}`}
          date={formatDateTime(order.createdAt, locale)}
        />

        <View style={[row, { gap: 24, marginBottom: 16 }]}>
          <View style={{ flex: 1 }}>
            <Words rtl={rtl} style={css.small}>
              {t("detail.supplier")}
            </Words>
            <Typed rtl={rtl} style={css.bold}>
              {order.supplierName}
            </Typed>
          </View>
          {order.expectedDate && (
            <View>
              <Words rtl={rtl} style={css.small}>
                {t("detail.expected")}
              </Words>
              <Words rtl={rtl} style={css.bold}>
                {formatDate(order.expectedDate, locale)}
              </Words>
            </View>
          )}
        </View>

        {/* On every page. */}
        <View
          fixed
          style={[row, css.row, css.bold, { borderBottomColor: "#1f2937" }]}
        >
          <Words rtl={rtl} style={{ width: width.name }}>
            {t("pdf.product")}
          </Words>
          <Words rtl={rtl} align={end} style={{ width: width.qty }}>
            {t("pdf.qty")}
          </Words>
          <Words rtl={rtl} align={end} style={{ width: width.cost }}>
            {t("form.cost")}
          </Words>
          <Words rtl={rtl} align={end} style={{ width: width.total }}>
            {t("detail.total")}
          </Words>
        </View>
        {order.lines.map((line) => (
          <View key={line.productId} wrap={false} style={[row, css.row]}>
            <View style={{ width: width.name }}>
              <Typed rtl={rtl}>{productName(line, locale)}</Typed>
            </View>
            <Words rtl={rtl} align={end} style={{ width: width.qty }}>
              {`${formatQty(line.qty, locale, false)} ${t(`units.${line.unit}`)}`}
            </Words>
            <Words rtl={rtl} align={end} style={{ width: width.cost }}>
              {money(line.unitCost)}
            </Words>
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
            <Amount
              rtl={rtl}
              style={css.total}
              label={t("detail.total")}
              value={money(order.total)}
            />
          </View>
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

export function renderPurchaseOrderPdf(
  input: PurchaseOrderPdfInput,
): Promise<Buffer> {
  return renderToBuffer(PurchaseOrderDocument(input));
}
