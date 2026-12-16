import { expect, it } from "vitest";

import { whatsappLink } from "./whatsapp";

it("opens the customer's chat with the message typed in", () => {
  const link = new URL(
    whatsappLink("فاتورة INV-1 & more\nhttps://a.b/c?d=e&f", "+201001234567"),
  );
  expect(link.origin + link.pathname).toBe("https://wa.me/201001234567");
  expect(link.searchParams.get("text")).toBe(
    "فاتورة INV-1 & more\nhttps://a.b/c?d=e&f",
  );
});

it("without a customer, WhatsApp asks who", () => {
  expect(whatsappLink("Hi", null)).toBe("https://wa.me/?text=Hi");
});
