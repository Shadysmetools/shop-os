import { normalizeSearch } from "@/lib/products/normalize-search";

import { displayPhone, stripPhone, westernDigits } from "./normalize-phone";

// T-CON-3: search contacts by part of a name or phone. A contact matches
// when its search text contains the search term.

/**
 * What a contact can be found by. The database keeps the same text in
 * contacts.search_text (migration contact_search): change both together.
 */
export const contactSearchText = (name: string, phone: string) =>
  `${westernDigits(normalizeSearch(name))} ${phone} ${displayPhone(phone)}`;

/** What was typed, in the same form as the search text. */
export function contactSearchTerm(typed: string): string {
  // Part of a phone (3 digits or more): no spaces or dashes, 0020 -> +20,
  // and +20 010... -> +20 10...
  const phone = stripPhone(typed).replace(/^\+200/, "+20");
  if (/^\+?\d{3,}$/.test(phone)) return phone;
  return westernDigits(normalizeSearch(typed)).trim();
}
