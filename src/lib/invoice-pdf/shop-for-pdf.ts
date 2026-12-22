import type { SupabaseClient } from "@supabase/supabase-js";

import { logoForPdf } from "./logo";

/** The shop's details and logo, as every PDF shows them (invoice, purchase
 * order). Without its logo is better than no PDF. */
export async function shopForPdf(supabase: SupabaseClient, shopId: string) {
  const shop = await supabase
    .from("shops")
    .select("name, currency, phone, address, logo_url")
    .eq("id", shopId)
    .single();
  if (shop.error) throw new Error("Could not read the shop");
  const { logo_url: logoPath, ...details } = shop.data;
  const logo = logoPath
    ? await supabase.storage.from("shop-logos").download(logoPath)
    : null;
  if (logo?.error) console.error("PDF logo failed", logo.error.message);
  return {
    shop: details as {
      name: string;
      currency: string;
      phone: string | null;
      address: string | null;
    },
    logo: logo?.data
      ? await logoForPdf(new Uint8Array(await logo.data.arrayBuffer()))
      : null,
  };
}
