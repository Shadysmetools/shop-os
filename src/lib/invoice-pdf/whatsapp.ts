/**
 * A link that opens WhatsApp with a message typed in, ready to send. With a
 * phone (+20 format, like every contact's) it opens that chat; without one,
 * WhatsApp asks who to send it to.
 */
export function whatsappLink(message: string, phone: string | null): string {
  const digits = phone?.replace(/\D/g, "") ?? "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
