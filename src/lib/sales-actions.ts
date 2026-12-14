"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getMyMembership, requireUser } from "@/lib/auth";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { requestEvents } from "@/lib/events/request-events";
import { can } from "@/lib/permissions";
import type { Product, Unit } from "@/lib/products/product-repository";
import { ProductService } from "@/lib/products/product-service";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { readQuotation } from "@/lib/sales/quotation-form";
import type { InvoiceResult, SalesResult } from "@/lib/sales/sales-repository";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";
import { searchParam } from "@/lib/validation/products";

// Server Actions for sales documents (T-SAL-1). They run with the user's own
// session; the database functions are the real check (my shop, my own sales
// if I'm a cashier, allowed status changes, enough stock). Errors come back
// as keys under Sales.errors.

/** The checks every action starts with: my open shop, and I may sell. */
async function salesContext() {
  const membership = await getMyMembership().catch(() => "failed" as const);
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "sales.create"))
    return { formError: "notAllowed" };
  return { shopId: membership.shop.id };
}

export type QuotationFormState = { formError?: string };

/** Add a quotation, or change a draft. Then open it. */
export async function saveQuotationAction(
  _prev: QuotationFormState,
  formData: FormData,
): Promise<QuotationFormState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  if (formIsForAnotherShop(formData, context.shopId))
    return { formError: "shopChanged" };
  const read = readQuotation(formData);
  if (!read.ok) return { formError: read.error };

  try {
    const result = await new SupabaseSalesRepository(
      await createClient(),
    ).saveQuotation(context.shopId, read.input);
    if (!result.ok) return { formError: result.error };
  } catch (error) {
    console.error("saveQuotationAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath("/app/sales");
  redirect(`/app/sales/${read.input.id}`);
}

export type StepFormState = {
  formError?: string;
  // notEnoughStock: which product, and how many there are.
  productId?: string;
  available?: number;
  done?: true;
};

const stepSchema = z.object({
  id: z.uuid(),
  step: z.enum(["confirm", "invoice", "cancel"]),
});

/** The buttons on a document: confirm, create invoice, cancel. The first two
 * make a new document, and open it. */
export async function moveSaleAction(
  _prev: StepFormState,
  formData: FormData,
): Promise<StepFormState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  const { shopId } = context;
  if (formIsForAnotherShop(formData, shopId))
    return { formError: "shopChanged" };
  const parsed = stepSchema.safeParse({
    id: formData.get("id"),
    step: formData.get("step"),
  });
  if (!parsed.success) return { formError: "notFound" };
  const { id, step } = parsed.data;

  let result: InvoiceResult | SalesResult;
  try {
    const repo = new SupabaseSalesRepository(await createClient());
    result = await repo[step](shopId, id);
  } catch (error) {
    console.error("moveSaleAction failed", error);
    return { formError: "generic" };
  }
  if (!result.ok) {
    const { error, ...details } = result;
    return { formError: error, ...("productId" in details ? details : {}) };
  }

  const opened = "id" in result ? result.id : id;
  if (step !== "confirm") await stockChanged(shopId, opened);
  revalidatePath("/app/sales");
  if (opened !== id) redirect(`/app/sales/${opened}`);
  revalidatePath(`/app/sales/${id}`);
  return { done: true };
}

/** T-INV-4: an invoice moved stock, so tell the listeners (low stock). It is
 * already saved: if this fails, log it and go on. */
async function stockChanged(shopId: string, documentId: string) {
  try {
    const sale = await new SupabaseSalesRepository(await createClient()).get(
      shopId,
      documentId,
    );
    if (sale?.type !== "invoice") return;
    const events = await requestEvents();
    await Promise.all(
      sale.lines.map(({ productId }) =>
        events.publish("stock.changed", { shopId, productId }),
      ),
    );
  } catch (error) {
    console.error("moveSaleAction: events failed", error);
  }
}

// ---------------------------------------------------------------------------
// The two search boxes of the quotation form. Only reads.
// ---------------------------------------------------------------------------
const FOUND = 8;

export type Found<T> =
  // exact: the text is this one's whole barcode, so a scan can add it.
  { ok: true; items: T[]; exact?: boolean } | { ok: false; error: string };
export type FoundContact = { id: string; name: string; phone: string };
export type FoundProduct = {
  id: string;
  nameAr: string | null;
  nameEn: string | null;
  unit: Unit;
  salePrice: number;
};

export async function findCustomersAction(
  text: unknown,
): Promise<Found<FoundContact>> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return { ok: false, error: context.formError! };
  try {
    const { items } = await new SupabaseContactRepository(
      await createClient(),
    ).search(context.shopId, {
      type: "customer",
      query: searchParam.parse(text),
      page: 1,
      pageSize: FOUND,
    });
    return {
      ok: true,
      items: items.map(({ id, name, phone }) => ({ id, name, phone })),
    };
  } catch (error) {
    console.error("findCustomersAction failed", error);
    return { ok: false, error: "searchFailed" };
  }
}

export async function findProductsAction(
  text: unknown,
): Promise<Found<FoundProduct>> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return { ok: false, error: context.formError! };
  const query = searchParam.parse(text);
  // Only what the form shows.
  const found = ({ id, nameAr, nameEn, unit, salePrice }: Product) => ({
    id,
    nameAr,
    nameEn,
    unit,
    salePrice,
  });
  try {
    const repo = new SupabaseProductRepository(await createClient());
    const scanned = await new ProductService(repo).findByBarcode(
      context.shopId,
      query,
    );
    // An archived product keeps its barcode, but isn't for sale.
    if (scanned?.isActive)
      return { ok: true, items: [found(scanned)], exact: true };
    const { items } = await repo.search(context.shopId, {
      query,
      page: 1,
      pageSize: FOUND,
    });
    return { ok: true, items: items.map(found) };
  } catch (error) {
    console.error("findProductsAction failed", error);
    return { ok: false, error: "searchFailed" };
  }
}
