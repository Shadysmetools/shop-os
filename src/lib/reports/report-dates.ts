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

/** `day` moved by `n` days: addDays("2026-11-30", 1) = "2026-12-01". */
export function addDays(day: string, n: number): string {
  // Plain calendar dates, counted in UTC, so a clock change never shifts one.
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

/** The `n` days up to and including `today`, oldest first. */
export function lastDays(today: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addDays(today, i - n + 1));
}
