import { toWesternDigits } from "@/lib/digits";

// T-AI-4 (ADR 0003 rule 4, a Strategy): which Claude model answers. Haiku
// for everyday questions (fast, cheap); Sonnet only for long-range reports
// (a month, a quarter, a year, a named month, more than 31 days), where
// reasoning over many rows matters. Change the choice here and nowhere else.

export type ModelChoice = {
  model: "claude-haiku-5-5" | "claude-sonnet-5-5";
  effort: "low" | "medium";
  /** Sonnet only: on a refusal the API retries on a fallback model. */
  fallbacks: boolean;
};

// Whole words only (review #209: أشهر منتج "most popular", الأربعاء, ربع كيلو
// were caught by parts of words). Arabic words lose a leading و/ف and then
// ال/بال/لل/ب/ل before the lookup: "وبالشهر" is "شهر".
const ENGLISH = new Set(
  "month months monthly quarter quarters quarterly year years yearly annual annually january february march april may june july august september october november december".split(
    " ",
  ),
);
const ARABIC = new Set(
  "شهر شهرين شهور الشهور شهري شهرية شهريا سنة سنه سنين سنوات سنتين سنوي سنوية سنويا يناير فبراير مارس أبريل ابريل مايو يونيو يوليو أغسطس اغسطس سبتمبر أكتوبر اكتوبر نوفمبر ديسمبر".split(
    " ",
  ),
);
// Only with ال: "الربع اللي فات" is a quarter, "ربع كيلو" is a quarter kilo;
// "العام ده" is this year, "بشكل عام" is "in general".
const ARABIC_EXACT = new Set(["الربع", "العام", "والعام"]);
// أشهر is "months" after a number ("٣ أشهر") or with ال ("الأشهر اللي
// فاتت"), else "most famous".
const MONTHS_AFTER_NUMBER = new Set(["أشهر", "اشهر"]);
const THE_MONTHS = new Set(["الأشهر", "الاشهر"]);
const DAYS = /^(days?|يوم|أيام|ايام)$/;

const stripArabic = (word: string) => {
  let w = word;
  if (/^[وف]/.test(w) && w.length > 3) w = w.slice(1);
  const prefix = /^(بال|لل|ال|ب|ل)/.exec(w);
  if (prefix && w.length - prefix[0].length >= 3) w = w.slice(prefix[0].length);
  return w;
};

function isLongRange(question: string): boolean {
  const words =
    toWesternDigits(question)
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .toLowerCase()
      // Harakat and tanween: "شهريًا" is "شهريا".
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .match(/[\p{L}\p{M}]+|\d+/gu) ?? [];
  return words.some((word, i) => {
    const before = words[i - 1];
    if (/^\d+$/.test(word)) return false;
    if (/^[a-z]+$/.test(word)) {
      if (!ENGLISH.has(word)) return DAYS.test(word) && Number(before) > 31;
      // "may I…" isn't the month. "a 2 year warranty", "12 month warranty"
      // (singular after a number) aren't ranges; "the last 2 years" is.
      if (word === "may") return false;
      return !(/^(year|month)$/.test(word) && /^\d+$/.test(before ?? ""));
    }
    if (ARABIC_EXACT.has(word) || THE_MONTHS.has(word)) return true;
    if (MONTHS_AFTER_NUMBER.has(word)) return /^\d+$/.test(before ?? "");
    if (DAYS.test(word)) return Number(before) > 31;
    return ARABIC.has(stripArabic(word));
  });
}

export function chooseModel(question: string): ModelChoice {
  return isLongRange(question)
    ? { model: "claude-sonnet-5-5", effort: "medium", fallbacks: true }
    : { model: "claude-haiku-5-5", effort: "low", fallbacks: false };
}
