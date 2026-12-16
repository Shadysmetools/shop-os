// Show an amount of money (T-ACC-7). Amounts are stored as integer minor
// units (piastres for EGP, CLAUDE.md rule 4); this only FORMATS them for
// display. Any money math stays in src/lib/pricing.ts.

/** Currencies a shop can pick (settings form and the shops.currency check). */
export const currencies = [
  "EGP",
  "SAR",
  "AED",
  "KWD",
  "QAR",
  "BHD",
  "OMR",
  "JOD",
  "USD",
  "EUR",
] as const;
export type Currency = (typeof currencies)[number];

/**
 * formatMoney(1250, "SAR", "ar") → "12.50 ر.س"
 * Western digits in every language (decided on #14): many Egyptian shops
 * print 12.50, not ١٢٫٥٠. KWD, BHD, OMR and JOD have 3 decimals.
 * signed: a plus too, for a line of a statement (+EGP 12.50).
 */
export function formatMoney(
  minorUnits: number,
  currency: string,
  locale: "ar" | "en",
  signed = false,
): string {
  const format = new Intl.NumberFormat(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-US",
    {
      style: "currency",
      currency,
      currencyDisplay: locale === "ar" ? "symbol" : "code",
      signDisplay: signed ? "exceptZero" : "auto",
    },
  );
  const decimals = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(minorUnits / 10 ** decimals);
}

/** 20.01 → "20.01%", in both languages (Western digits, like money). */
export const formatPercent = (pct: number) => `${Number(pct.toFixed(4))}%`;
