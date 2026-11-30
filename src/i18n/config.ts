// The languages Shop OS speaks. Arabic first: our customers are Egyptian shops.
export const locales = ["ar", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "ar";

// The visitor's choice is remembered in this cookie (no /ar or /en in the URL).
// Later the shop's own language setting (T-ACC-7) will decide it after login.
export const LOCALE_COOKIE = "NEXT_LOCALE";

export function isLocale(value: string | undefined): value is Locale {
  return locales.includes(value as Locale);
}

// Arabic is read right to left. <html dir="rtl"> mirrors the whole layout.
export function directionOf(locale: Locale): "rtl" | "ltr" {
  return locale === "ar" ? "rtl" : "ltr";
}
