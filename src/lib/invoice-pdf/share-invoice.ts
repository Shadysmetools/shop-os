import { getLocale, getTranslations } from "next-intl/server";

import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { formatMoney } from "@/lib/format-money";
import { createClient } from "@/lib/supabase/server";

import { loadInvoicePdf } from "./load-invoice-pdf";
import { whatsappLink } from "./whatsapp";

const BUCKET = "invoice-pdfs";
const SEVEN_DAYS = 7 * 24 * 60 * 60; // seconds

/**
 * T-SAL-7: saves the invoice's PDF in the shop's private folder and returns
 * the WhatsApp link that sends it. Whoever gets the PDF's link can open it
 * without an account, for 7 days. Null: no such invoice for me. Throws when
 * Storage doesn't answer.
 */
export async function shareInvoice(id: string): Promise<string | null> {
  const invoice = await loadInvoicePdf(id);
  if (!invoice) return null;
  const { sale, shop, pdf } = invoice;

  // With my own session: the policies check that I may see this invoice.
  const supabase = await createClient();
  const path = `${shop.id}/${sale.id}.pdf`;
  const files = supabase.storage.from(BUCKET);
  const saved = await files.upload(path, pdf, {
    contentType: "application/pdf",
    upsert: true, // shared before: it may have been paid since
  });
  if (saved.error) throw saved.error;
  const signed = await files.createSignedUrl(path, SEVEN_DAYS);
  if (signed.error) throw signed.error;

  const customer = sale.contactId
    ? await new SupabaseContactRepository(supabase).get(shop.id, sale.contactId)
    : null;
  const t = await getTranslations("Sales.pdf");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const message = t("message", {
    shop: shop.name,
    number: sale.number,
    total: formatMoney(sale.total, shop.currency, locale),
  });
  return whatsappLink(
    `${message}\n${signed.data.signedUrl}`,
    customer?.phone ?? null,
  );
}
