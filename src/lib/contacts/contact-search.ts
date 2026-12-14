import { normalizeSearch } from "@/lib/products/normalize-search";

import { displayPhone, stripPhone, westernDigits } from "./normalize-phone";

// T-CON-3: search contacts by part of a name or phone. A contact matches
// when its search text contains the search term.

// Not seen on screen, but there when a name is pasted from WhatsApp:
// direction marks, joiners and zero-width spaces.
const marks = /[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
// Spaces of every kind, also the hard space (U+00A0).
const spaces = /[\t-\r \u00a0\u2000-\u200a\u202f\u205f\u3000]+/g;

const searchForm = (text: string) =>
  westernDigits(normalizeSearch(text.replace(marks, "").replace(spaces, " ")));

/**
 * What a contact can be found by. The database has the same function,
 * public.contact_search_text (migration contact_search): change both.
 */
export const contactSearchText = (name: string, phone: string) =>
  `${searchForm(name)} ${phone} ${displayPhone(phone)}`;

/** What was typed, in the same form as the search text. */
export function contactSearchTerm(typed: string): string {
  // Part of a phone (3 digits or more): no spaces or dashes, 0020 -> +20,
  // and +20 010... or 20 010... -> +20 10...
  const phone = stripPhone(typed).replace(/^\+?200(?=1|$)/, "+20");
  if (/^\+?\d{3,}$/.test(phone)) return phone;
  return searchForm(typed).trim();
}
