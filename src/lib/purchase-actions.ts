"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getMyMembership, requireUser } from "@/lib/auth";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { can } from "@/lib/permissions";
import { ProductService } from "@/lib/products/product-service";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import type { Product, Unit } from "@/lib/products/product-repository";
import { readPurchaseOrder } from "@/lib/purchasing/purchase-form";
import { SupabasePurchaseRepository } from "@/lib/purchasing/supabase-purchase-repository";
import type { Found, FoundContact } from "@/lib/sales-actions";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";
import { searchParam } from "@/lib/validation/products";

// Server Actions for purchase orders (T-PUR-1). They run with the user's own
// session; the database functions are the real check (owner or manager, my
// shop, a supplier, allowed status changes). Errors come back as keys under
// Purchases.errors.

/** Every action starts here: my open shop, and I may buy (not a cashier:
 * purchase orders are cost prices, T-INV-8). */
async function purchasingContext() {
  const membership = await getMyMembership().catch(() => "failed" as const);
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "products.manage"))
    return { formError: "notAllowed" };
  return { shopId: membership.shop.id };
}

export type PurchaseFormState = { formError?: string };

/** Make a draft, or change one. Then open it. */
export async function savePurchaseOrderAction(
  _prev: PurchaseFormState,
  formData: FormData,
): Promise<PurchaseFormState> {
  await requireUser();
  const context = await purchasingContext();
  if ("formError" in context) return context;
  if (formIsForAnotherShop(formData, context.shopId))
    return { formError: "shopChanged" };
  const read = readPurchaseOrder(formData);
  if (!read.ok) return { formError: read.error };
  try {
    const result = await new SupabasePurchaseRepository(
      await createClient(),
    ).save(context.shopId, read.input);
    if (!result.ok) return { formError: result.error };
  } catch (error) {
    console.error("savePurchaseOrderAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath("/app/purchases");
  redirect(`/app/purchases/${read.input.id}`);
}

export type PurchaseStepState = { formError?: string; done?: true };

const stepSchema = z.object({
  id: z.uuid(),
  step: z.enum(["send", "cancel"]),
});

/** Mark sent, or cancel. */
export async function movePurchaseOrderAction(
  _prev: PurchaseStepState,
  formData: FormData,
): Promise<PurchaseStepState> {
  await requireUser();
  const context = await purchasingContext();
  if ("formError" in context) return context;
  if (formIsForAnotherShop(formData, context.shopId))
    return { formError: "shopChanged" };
  const parsed = stepSchema.safeParse({
    id: formData.get("id"),
    step: formData.get("step"),
  });
  if (!parsed.success) return { formError: "notFound" };
  const { id, step } = parsed.data;
  try {
    const repo = new SupabasePurchaseRepository(await createClient());
    const result =
      step === "send"
        ? await repo.markSent(context.shopId, id)
        : await repo.cancel(context.shopId, id);
    if (!result.ok) return { formError: result.error };
  } catch (error) {
    console.error("movePurchaseOrderAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath("/app/purchases");
  revalidatePath(`/app/purchases/${id}`);
  return { done: true };
}

const FOUND = 8;

/** Suppliers, and contacts who are both: never a customer only (PRD 05). */
export async function findSuppliersAction(
  text: unknown,
): Promise<Found<FoundContact>> {
  await requireUser();
  const context = await purchasingContext();
  if ("formError" in context) return { ok: false, error: context.formError! };
  try {
    const { items } = await new SupabaseContactRepository(
      await createClient(),
    ).search(context.shopId, {
      type: "supplier",
      query: searchParam.parse(text),
      page: 1,
      pageSize: FOUND,
    });
    return {
      ok: true,
      items: items.map(({ id, name, phone }) => ({ id, name, phone })),
    };
  } catch (error) {
    console.error("findSuppliersAction failed", error);
    return { ok: false, error: "searchFailed" };
  }
}

export type FoundPurchaseProduct = {
  id: string;
  nameAr: string | null;
  nameEn: string | null;
  unit: Unit;
  costPrice: number; // piastres: what it costs now, to start from
};

/** Products to order, with their cost (owners and managers see it). */
export async function findPurchaseProductsAction(
  text: unknown,
): Promise<Found<FoundPurchaseProduct>> {
  await requireUser();
  const context = await purchasingContext();
  if ("formError" in context) return { ok: false, error: context.formError! };
  const shown = (products: Product[]) =>
    products.map(({ id, nameAr, nameEn, unit, costPrice }) => ({
      id,
      nameAr,
      nameEn,
      unit,
      costPrice: costPrice ?? 0,
    }));
  try {
    const query = searchParam.parse(text);
    const repo = new SupabaseProductRepository(await createClient());
    const scanned = await new ProductService(repo).findByBarcode(
      context.shopId,
      query,
    );
    if (scanned?.isActive)
      return { ok: true, items: shown([scanned]), exact: true };
    const { items } = await repo.search(context.shopId, {
      query,
      page: 1,
      pageSize: FOUND,
    });
    return { ok: true, items: shown(items) };
  } catch (error) {
    console.error("findPurchaseProductsAction failed", error);
    return { ok: false, error: "searchFailed" };
  }
}
