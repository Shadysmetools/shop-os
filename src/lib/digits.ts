// Arabic keyboards type ٠١٢٣٤٥٦٧٨٩ and ٫ (the Arabic decimal mark).
// Everything we save uses Western digits, so convert what people type.
const arabicDigits = "٠١٢٣٤٥٦٧٨٩";

/** "١٢٫٥" → "12.5" (other characters are kept as they are). */
export function toWesternDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .replace(/٫/g, ".");
}
