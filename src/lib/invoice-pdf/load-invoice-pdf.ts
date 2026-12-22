import { getLocale, getTranslations } from "next-intl/server";

import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { saleIdParam } from "@/lib/validation/sales";

import { renderInvoicePdf } from "./invoice-pdf";
import { shopForPdf } from "./shop-for-pdf";

/**
 * T-SAL-7: the PDF of an invoice of my open shop, in the language on my
 * screen, like the receipt. Null: no such invoice for me (another shop's,
 * another cashier's, a quotation, a cancelled one).
 */
export async function loadInvoicePdf(id: string) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create")) return null;
  const saleId = saleIdParam.safeParse(id);
  if (!saleId.success) return null;

  const supabase = await createClient();
  const shopId = membership.shop.id;
  const sale = await new SupabaseSalesRepository(supabase).get(
    shopId,
    saleId.data,
  );
  if (sale?.type !== "invoice" || sale.status !== "posted") return null;
  const { shop, logo } = await shopForPdf(supabase, shopId);
  const pdf = await renderInvoicePdf({
    sale,
    shop,
    logo,
    locale: (await getLocale()) === "en" ? "en" : "ar",
    t: await getTranslations("Sales"),
  });
  return { sale, shop: membership.shop, pdf };
}
