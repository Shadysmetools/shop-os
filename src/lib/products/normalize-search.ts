// T-INV-9: one way to write Arabic (and Latin) for search. Product names
// are stored as typed; search compares normalizeSearch(name) with
// normalizeSearch(what was typed). The database has the same function,
// public.normalize_search (migration 20261215090000_arabic_search.sql),
// for the products.search_text column. arabic-search.db.test.ts checks
// that both give the same answer for every example below.
//
// Changing a rule? Change both, in a NEW migration that also recomputes
// products.search_text (Postgres does not redo stored rows when the
// function changes): otherwise old products can't be found any more.

// Written as code point numbers: most of these marks are invisible on
// screen, so they'd be impossible to read or check as typed characters.
const char = (codePoint: number) => String.fromCodePoint(codePoint);

// Removed: tashkeel (fatha, damma, kasra, shadda, sukun, tanween...:
// U+064B to U+065F), the small alef above (U+0670) and tatweel, the
// stretching line (U+0640).
function isMark(codePoint: number) {
  return (
    (codePoint >= 0x064b && codePoint <= 0x065f) ||
    codePoint === 0x0670 ||
    codePoint === 0x0640
  );
}

// Replaced: أ إ آ ٱ → ا, ى → ي, ة → ه
const letters = new Map<string, string>([
  [char(0x0623), char(0x0627)], // أ → ا
  [char(0x0625), char(0x0627)], // إ → ا
  [char(0x0622), char(0x0627)], // آ → ا
  [char(0x0671), char(0x0627)], // ٱ → ا
  [char(0x0649), char(0x064a)], // ى → ي
  [char(0x0629), char(0x0647)], // ة → ه
]);

export function normalizeSearch(text: string): string {
  let result = "";
  for (const letter of text) {
    if (isMark(letter.codePointAt(0)!)) continue;
    result += letters.get(letter) ?? letter;
  }
  return result.toLowerCase();
}

/**
 * Normalised text -> an ILIKE pattern "contains this". \, % and _ are
 * escaped: the text is matched as plain text.
 */
export const containsPattern = (normalized: string) =>
  `%${normalized.replace(/[\\%_]/g, "\\$&")}%`;

/** [typed, normalized]: the cases both normalizers must agree on. */
export const normalizeSearchExamples: [string, string][] = [
  ["شاحن أيفون", "شاحن ايفون"],
  ["إسورة", "اسوره"],
  ["آلة", "اله"],
  [`${char(0x0671)}لقرآن`, "القران"], // ٱلقرآن
  ["مستشفى", "مستشفي"],
  [`ع${char(0x064f)}لب${char(0x064e)}ة${char(0x064c)}`, "علبه"], // عُلبَةٌ
  [`ش${char(0x0640).repeat(3)}احن`, "شاحن"], // شـــاحن
  [`ا${char(0x0670)}`, "ا"], // small alef above
  ["iPhone 15 Case", "iphone 15 case"],
  ["CASE-IP15-BLK", "case-ip15-blk"],
  ["6291041500213", "6291041500213"],
  ["", ""],
];
