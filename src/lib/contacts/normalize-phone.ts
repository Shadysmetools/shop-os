// T-CON-1: one way to write a phone number: +20 format, "+201001234567".
// Use it on save and to look up a WHOLE number, so 010..., 0020... and
// ٠١٠... are the same person. (Part of a number, like "0100", gives null:
// search uses contactSearchTerm, T-CON-3.) The contacts table refuses any
// other format (contacts_phone_check).

// What may follow +20. Not hotlines (19xxx) or 0800: PRD 03.
const egyptian = new RegExp(
  "^(" +
    [
      "1[0125]\\d{8}", // mobiles: 010, 011, 012, 015
      "2\\d{8}", // Cairo and Giza: 02
      "3\\d{7}", // Alexandria: 03
      "13\\d{7}", // Banha: 013
      "[4-9]\\d{8}", // other cities: 040, 050, 088...
    ].join("|") +
    ")$",
);

/** Arabic (٠-٩) and Persian (۰-۹) digits -> 0-9. */
export const westernDigits = (text: string) =>
  text.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));

/** A phone, or part of one, without the decoration; 00 at the start -> +. */
export const stripPhone = (typed: string) =>
  westernDigits(typed)
    // Spaces, dashes, dots, brackets, and the invisible direction marks that
    // come along when a number is copied from WhatsApp.
    .replace(/[\s\p{Pd}\p{Cf}.()]/gu, "")
    .replace(/^00/, "+");

/** The number in +20 format (or +other country), or null if it isn't one. */
export function normalizePhone(typed: string): string | null {
  const text = stripPhone(typed);
  if (!/^\+?\d+$/.test(text)) return null;

  if (text.startsWith("+") && !text.startsWith("+20"))
    return isForeign(text) ? text : null;

  // Egypt: +20100..., 20100..., 0100..., or 100... (Excel drops the 0).
  const national = text.replace(/^\+20/, "").replace(/^0/, "");
  if (egyptian.test(national)) return `+20${national}`;
  const without20 = text.replace(/^20/, "");
  return egyptian.test(without20) ? `+20${without20}` : null;
}

/** A saved phone the way people here write it: +20100... -> 0100... */
export const displayPhone = (phone: string) => phone.replace(/^\+20/, "0");

/** Worth a WhatsApp button? Not for an Egyptian landline. */
export const hasWhatsApp = (phone: string) =>
  !phone.startsWith("+20") || /^\+201[0125]/.test(phone);

// Another country: + and up to 15 digits (the international limit). +1 (USA,
// Canada) and +21x are checked more closely: an Egyptian number with a 0 too
// many or too few ("001001234567") looks like them.
function isForeign(phone: string) {
  if (phone.startsWith("+1")) return /^\+1[2-9]\d{9}$/.test(phone);
  return /^\+[1-9]\d{7,14}$/.test(phone) && !/^\+21[04579]/.test(phone);
}
