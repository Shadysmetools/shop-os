import { describe, expect, it } from "vitest";

import { contactSearchTerm, contactSearchText } from "./contact-search";

// T-CON-3: what is typed in the search box finds the saved contact.
const finds = (typed: string, name: string, phone = "+201001234567") =>
  contactSearchText(name, phone).includes(contactSearchTerm(typed));

describe("contact search", () => {
  it.each([
    ["احمد", "أحمد علي"],
    ["أحمد", "احمد علي"],
    ["فاطمه", "فاطمة"],
    ["مُنى", "مني"],
    ["DELTA", "Delta Parts"],
    ["٢٤", "محل 24"],
    ["24", "محل ٢٤"],
    // Pasted from WhatsApp: an invisible direction mark, a hard space.
    ["احمد علي", "أحمد\u200f علي"],
    ["\u202bاحمد علي\u202c", "أحمد علي"],
    ["منى حسن", "منى\u00a0حسن"],
    ["منى  حسن", "منى   حسن"],
  ])("name: %j finds %j", (typed, name) => {
    expect(finds(typed, name)).toBe(true);
  });

  it.each([
    "01001234567",
    "٠١٠٠١٢٣٤٥٦٧",
    "+20 100 123 4567",
    "0020 100-123-4567",
    "201001234567",
    "+20 0100 123",
    "20 0100 123",
    "0100 12",
    "010",
    "4567", // the last digits
    "+",
  ])("phone: %j finds +201001234567", (typed) => {
    expect(finds(typed, "Mona")).toBe(true);
  });

  it("a phone of another country, with 00 or +", () => {
    expect(finds("00966 50", "Saad", "+966501234567")).toBe(true);
    expect(finds("+966 50", "Saad", "+966501234567")).toBe(true);
  });

  it("doesn't find someone else", () => {
    expect(finds("محمد", "أحمد")).toBe(false);
    expect(finds("0111", "Mona")).toBe(false);
  });

  it("a short number with a space stays as typed (a name like 'Shop 2 4')", () => {
    expect(finds("2 4", "Shop 2 4")).toBe(true);
  });
});
