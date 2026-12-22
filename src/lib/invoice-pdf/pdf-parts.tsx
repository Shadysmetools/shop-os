import { join } from "node:path";

import { Font, Image, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ComponentProps, ReactNode } from "react";

// The parts every PDF of the shop is made of: the invoice (T-SAL-7) and the
// purchase order (T-PUR-1). react-pdf has its own small layout engine: no
// Tailwind and no "start/end" here, so `startOf()` picks left or right. Cairo
// (fonts/, with its licence) has the Arabic letters, and react-pdf joins them.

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
export const printable = (text: string) =>
  text
    .replace(
      /[^\p{Script=Arabic}\p{Script=Latin}\p{M}\p{N}\p{P}\p{Sc}\p{Sm}\s]/gu,
      "",
    )
    .replace(/\s+/g, " ")
    .trim() || "-";

const grey = "#5b6472";
export const css = StyleSheet.create({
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
export const startOf = (rtl: boolean) => (rtl ? "right" : "left");
export const endOf = (rtl: boolean) => (rtl ? "left" : "right");
export const across = (rtl: boolean) =>
  ({ flexDirection: rtl ? "row-reverse" : "row" }) as const;
type Style = NonNullable<ComponentProps<typeof View>["style"]>;
type Part = { rtl: boolean; style?: Style };

/** Our own words and numbers. */
export function Words({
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
export function Typed({
  rtl,
  style = {},
  children,
}: Part & { children: string }) {
  const letter = children.match(/\p{L}/u)?.[0];
  const arabic = letter ? /\p{Script=Arabic}/u.test(letter) : rtl;
  const direction = arabic ? "rtl" : "ltr";
  return (
    <Text style={[{ direction, textAlign: startOf(rtl) }, style]}>
      {printable(children)}
    </Text>
  );
}

export function Amount({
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

/** The shop on the start side, the document's name and date on the end side. */
export function ShopHeader({
  rtl,
  shop,
  logo,
  title,
  date,
}: {
  rtl: boolean;
  shop: { name: string; phone: string | null; address: string | null };
  logo: Buffer | null; // from logoForPdf
  title: string;
  date: string;
}) {
  const row = across(rtl);
  const start = startOf(rtl);
  const end = endOf(rtl);
  return (
    <View style={[row, { justifyContent: "space-between", marginBottom: 24 }]}>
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
            <Text style={[css.small, { direction: "ltr", textAlign: start }]}>
              {shop.phone}
            </Text>
          )}
        </View>
      </View>
      <View style={{ width: "38%" }}>
        <Words rtl={rtl} align={end} style={{ fontSize: 15, fontWeight: 700 }}>
          {title}
        </Words>
        <Words rtl={rtl} align={end} style={css.small}>
          {date}
        </Words>
      </View>
    </View>
  );
}
