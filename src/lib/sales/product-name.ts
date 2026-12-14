/** A product's name in this language, or the other one if it has only that. */
export const productName = (
  { nameAr, nameEn }: { nameAr: string | null; nameEn: string | null },
  locale: "ar" | "en",
): string => (locale === "ar" ? (nameAr ?? nameEn) : (nameEn ?? nameAr)) ?? "";
