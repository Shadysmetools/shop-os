import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";

import { getMyMembership, requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/format-money";
import { can } from "@/lib/permissions";
import { SupabasePurchaseRepository } from "@/lib/purchasing/supabase-purchase-repository";
import { createClient } from "@/lib/supabase/server";

import {
  renderPurchaseOrderPdf,
  type PurchasesTranslator,
} from "./purchase-order-pdf";
import { shopForPdf } from "./shop-for-pdf";
import { whatsappLink } from "./whatsapp";

const BUCKET = "purchase-order-pdfs";
const SEVEN_DAYS = 7 * 24 * 60 * 60; // seconds

/** True: it may go to the supplier (not a cancelled one). */
export const canSharePurchaseOrder = (order: { status: string }) =>
  order.status !== "cancelled";

/**
 * T-PUR-1: the PDF of a purchase order of my open shop, in the language on
 * my screen. Owners and managers (it shows costs). Null: no such order for
 * me, or it was cancelled.
 */
export async function loadPurchaseOrderPdf(id: string) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage")) return null;
  const orderId = z.uuid().safeParse(id);
  if (!orderId.success) return null;

  const supabase = await createClient();
  const shopId = membership.shop.id;
  const order = await new SupabasePurchaseRepository(supabase).get(
    shopId,
    orderId.data,
  );
  if (!order || !canSharePurchaseOrder(order)) return null;
  const { shop, logo } = await shopForPdf(supabase, shopId);
  const t = (await getTranslations("Purchases")) as PurchasesTranslator;
  const locale: "ar" | "en" = (await getLocale()) === "en" ? "en" : "ar";
  const pdf = await renderPurchaseOrderPdf({ order, shop, logo, locale, t });
  return { order, shop: membership.shop, pdf, t, locale, supabase };
}

/**
 * Saves the PDF in the shop's private folder and returns the WhatsApp link
 * to the supplier that sends it. Whoever gets the PDF's link can open it
 * without an account, for 7 days. Null: no such order for me. Throws when
 * Storage doesn't answer.
 */
export async function sharePurchaseOrder(id: string): Promise<string | null> {
  const loaded = await loadPurchaseOrderPdf(id);
  if (!loaded) return null;
  const { order, shop, pdf, t, locale, supabase } = loaded;

  // With my own session: the policies check that I may see this order.
  const path = `${shop.id}/${order.id}.pdf`;
  const files = supabase.storage.from(BUCKET);
  const saved = await files.upload(path, pdf, {
    contentType: "application/pdf",
    upsert: true, // shared before: it may have been edited since
  });
  if (saved.error) throw saved.error;
  const signed = await files.createSignedUrl(path, SEVEN_DAYS);
  if (signed.error) throw signed.error;

  const message = t("pdf.message", {
    number: order.number,
    shop: shop.name,
    total: formatMoney(order.total, shop.currency, locale),
  });
  return whatsappLink(
    `${message}\n${signed.data.signedUrl}`,
    order.supplierPhone,
  );
}
