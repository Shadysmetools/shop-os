// T-REP-1: report days are days in the shop's time zone (PRD 06), written
// YYYY-MM-DD, the way the report functions take them.

/** Today's date in `timeZone`, e.g. "2026-11-11". */
export function shopToday(timeZone: string, now = new Date()): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Today in Cairo, every shop's time zone for now (shops.timezone). */
export const cairoToday = (now = new Date()) => shopToday("Africa/Cairo", now);
