// Show stock quantities and the time of a stock change (T-INV-3). DISPLAY
// only. Western digits in every language, like formatMoney (decided on #14).

const numberLocale = (locale: "ar" | "en") =>
  locale === "ar" ? "ar-EG-u-nu-latn" : "en";

/** formatQty(-3, "en", true) → "-3"; formatQty(2.5, "en", false) → "2.5" */
export function formatQty(
  qty: number,
  locale: "ar" | "en",
  signed: boolean,
): string {
  return new Intl.NumberFormat(numberLocale(locale), {
    maximumFractionDigits: 3, // the database keeps 3 (2.125 kg)
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(qty);
}

/**
 * "8 Dec 2026, 2:05 PM" in Cairo time. Shops don't pick a time zone yet,
 * and the server runs in UTC, so without this every time would be 2 hours
 * off for an Egyptian shop.
 */
export function formatDateTime(iso: string, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(numberLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Cairo",
  }).format(new Date(iso));
}

/** "10 Dec 2026": the day only, in Cairo time (like formatDateTime). */
export function formatDate(iso: string, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(numberLocale(locale), {
    dateStyle: "medium",
    timeZone: "Africa/Cairo",
  }).format(new Date(iso));
}
