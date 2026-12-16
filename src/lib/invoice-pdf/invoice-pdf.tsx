import { join } from "node:path";

import {
  Document,
  Font,
  Image,
  Page,
  renderToBuffer,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import type { ComponentProps, ReactNode } from "react";

import { formatMoney, formatPercent } from "@/lib/format-money";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import { documentTotal } from "@/lib/pricing";
import { paymentRows, type SalesTranslator } from "@/lib/sales/payment-rows";
import { productName } from "@/lib/sales/product-name";
import type { SalesDocument } from "@/lib/sales/sales-repository";

// T-SAL-7: an invoice as an A4 PDF, in Arabic (from the right) or English.
// react-pdf has its own small layout engine: no Tailwind and no "start/end"
// here, so `side()` picks left or right. Cairo (fonts/, with its licence) has
// the Arabic letters, and react-pdf joins them.

const fonts = join(process.cwd(), "src/lib/invoice-pdf/fonts");
Font.register({
  family: "Cairo",
  fonts: [
    { src: join(fonts, "Cairo-Regular.ttf") },
    { src: join(fonts, "Cairo-Bold.ttf"), fontWeight: 700 },
  ],
});
// Never break a word with "-" (wrong in Arabic), except one longer than a line.
Font.registerHyphenationCallback((word) =>
  word.length > 30 ? (word.match(/.{1,15}/gu) ?? [word]) : [word],
);

// Cairo has Arabic and Latin letters. Anything else a name may hold (an emoji,
// Chinese) would be printed as a wrong sign on top of the next one.
const printable = (text: string) =>
  text
    .replace(
      /[^\p{Script=Arabic}\p{Script=Latin}\p{M}\p{N}\p{P}\p{Sc}\p{Sm}\s]/gu,
      "",
    )
    .replace(/\s+/g, " ")
    .trim() || "-";

const grey = "#5b6472";
const css = StyleSheet.create({
  page: {
    fontFamily: "Cairo",
    fontSize: 10,
    paddingTop: 40,
    paddingHorizontal: 40,
    paddingBottom: 56,
  },
  bold: { fontWeight: 700 },
  total: { fontSize: 13, fontWeight: 700 },
  small: { fontSize: 9, color: grey },
  row: { paddingVertical: 6, borderBottom: "0.5 solid #d5d9e0" },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 40,
    right: 40,
    textAlign: "center",
    fontSize: 8,
    color: grey,
  },
});

// The small parts. `rtl`: is the page in Arabic?
const startOf = (rtl: boolean) => (rtl ? "right" : "left");
const endOf = (rtl: boolean) => (rtl ? "left" : "right");
const across = (rtl: boolean) =>
  ({ flexDirection: rtl ? "row-reverse" : "row" }) as const;
type Style = NonNullable<ComponentProps<typeof View>["style"]>;
type Part = { rtl: boolean; style?: Style };

/** Our own words and numbers. */
function Words({
  rtl,
  align = startOf(rtl),
  style = {},
  children,
}: Part & { align?: "left" | "right" | "center"; children: ReactNode }) {
  const direction = rtl ? "rtl" : "ltr";
  return (
    <Text style={[{ direction, textAlign: align }, style]}>{children}</Text>
  );
}

/** What somebody typed: a name, an address. Like <bdi>, in its own direction. */
function Typed({ rtl, style = {}, children }: Part & { children: string }) {
  const letter = children.match(/\p{L}/u)?.[0];
  const arabic = letter ? /\p{Script=Arabic}/u.test(letter) : rtl;
  const direction = arabic ? "rtl" : "ltr";
  return (
    <Text style={[{ direction, textAlign: startOf(rtl) }, style]}>
      {printable(children)}
    </Text>
  );
}

function Amount({
  rtl,
  style = {},
  label,
  value,
}: Part & { label: string; value: string }) {
  return (
    <View
      style={[
        across(rtl),
        { justifyContent: "space-between", paddingVertical: 2 },
        style,
      ]}
    >
      <Words rtl={rtl}>{label}</Words>
      <Words rtl={rtl} align={endOf(rtl)}>
        {value}
      </Words>
    </View>
  );
}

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
  const start = startOf(rtl);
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
        <View
          style={[row, { justifyContent: "space-between", marginBottom: 24 }]}
        >
          <View style={[row, { width: "58%", gap: 12 }]}>
            {logo && (
              // eslint-disable-next-line jsx-a11y/alt-text -- not an <img>
              <Image
                src={logo}
                style={{ height: 56, maxWidth: 110, objectFit: "contain" }}
              />
            )}
            <View style={{ flex: 1 }}>
              <Typed rtl={rtl} style={{ fontSize: 15, fontWeight: 700 }}>
                {shop.name}
              </Typed>
              {shop.address && (
                <Typed rtl={rtl} style={css.small}>
                  {shop.address}
                </Typed>
              )}
              {shop.phone && (
                <Text
                  style={[css.small, { direction: "ltr", textAlign: start }]}
                >
                  {shop.phone}
                </Text>
              )}
            </View>
          </View>
          <View style={{ width: "38%" }}>
            <Words
              rtl={rtl}
              align={end}
              style={{ fontSize: 15, fontWeight: 700 }}
            >
              {`${t("types.invoice")} ${sale.number}`}
            </Words>
            <Words rtl={rtl} align={end} style={css.small}>
              {formatDateTime(sale.createdAt, locale)}
            </Words>
          </View>
        </View>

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
