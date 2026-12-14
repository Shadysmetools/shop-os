// T-CON-1: one way to write a phone number: +20 format, "+201001234567".
// Use it on save AND on search, so 010..., 0020... and ٠١٠... are the same
// person. The contacts table refuses any other format (contacts_phone_check).

// What may follow +20. Change it together with contacts_phone_check.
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

/** The number in +20 format (or +other country), or null if it isn't one. */
export function normalizePhone(typed: string): string | null {
  const text = typed
    // Arabic (٠-٩) and Persian (۰-۹) digits -> 0-9.
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf))
    // Spaces, dashes, dots, brackets, and the invisible direction marks that
    // come along when a number is copied from WhatsApp.
    .replace(/[\s\p{Pd}\p{Cf}.()]/gu, "")
    .replace(/^00/, "+");
  if (!/^\+?\d+$/.test(text)) return null;

  // Another country: + and up to 15 digits (the international limit).
  if (text.startsWith("+") && !text.startsWith("+20"))
    return /^\+[1-9]\d{7,14}$/.test(text) ? text : null;

  // Egypt: +20100..., 20100..., 0100..., or 100... (Excel drops the 0).
  const national = text.replace(/^(\+20|20(?=1\d{9}$))/, "").replace(/^0/, "");
  return egyptian.test(national) ? `+20${national}` : null;
}
