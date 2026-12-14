"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getMyMembership, requireUser } from "@/lib/auth";
import { requestEvents } from "@/lib/events/request-events";
import { can } from "@/lib/permissions";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { changeStock } from "@/lib/stock/stock-form";
import { SupabaseStockRepository } from "@/lib/stock/supabase-stock-repository";
import { createClient } from "@/lib/supabase/server";

// Server Action for the "Adjust stock" form (T-INV-3). Runs with the user's
// own session; the database function adjust_stock is the real check (your
// shop, owner or manager, never below zero). can() gives a clear message
// first. Errors come back as keys under Stock.errors.

export type StockFormState = {
  errors?: Record<string, string>; // field -> key
  formError?: string;
  saved?: boolean;
};

export async function adjustStockAction(
  _prev: StockFormState,
  formData: FormData,
): Promise<StockFormState> {
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "products.manage")) {
    return { formError: "notAllowed" };
  }
  // The product's id comes from a hidden field: anyone can change it, so it
  // must at least look like an id before it goes into a path or a query.
  const productId = z.uuid().safeParse(formData.get("productId"));
  if (!productId.success) return { formError: "notFound" };

  let result;
  try {
    const supabase = await createClient();
    // T-ACC-15: someone in two shops may read both through RLS, so the
    // product must be in the shop that is OPEN, not just any of theirs.
    const product = await new SupabaseProductRepository(supabase).get(
      membership.shop.id,
      productId.data,
    );
    if (!product) return { formError: "notFound" };
    result = await changeStock(
      new SupabaseStockRepository(supabase),
      productId.data,
      formData,
    );
  } catch (error) {
    // Not an expected problem (an outage, or the role changed meanwhile and
    // the database said no): a general message, nothing saved. Logged, so
    // it shows in the Vercel logs.
    console.error("adjustStockAction failed", error);
    return { formError: "generic" };
  }
  if (!result.ok) {
    const { form, ...errors } = result.errors;
    return form ? { formError: form } : { errors };
  }

  // T-INV-4: tell the listeners (the low-stock check). The change is
  // already saved: if the events fail, log it and still say "saved", or a
  // retry would change the stock twice. (A failing listener is logged by
  // the bus itself.)
  try {
    await (
      await requestEvents()
    ).publish("stock.changed", {
      shopId: membership.shop.id,
      productId: productId.data,
    });
  } catch (error) {
    console.error("adjustStockAction: events failed", error);
  }

  revalidatePath(`/app/products/${productId.data}`);
  return { saved: true };
}
