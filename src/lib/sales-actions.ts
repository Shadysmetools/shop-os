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
import {
  readInvoicePayment,
  readQuickSale,
  readQuotation,
  readReturn,
} from "@/lib/sales/quotation-form";
import type {
  NextResult,
  QuickSaleResult,
  SalesResult,
} from "@/lib/sales/sales-repository";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { SupabaseStockRepository } from "@/lib/stock/supabase-stock-repository";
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
  return { shopId: membership.shop.id, role: membership.role };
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
  over?: number; // overLimit: by how much
  done?: true;
};

export type QuickSaleState = {
  formError?: string;
  productId?: string; // notEnoughStock
  available?: number;
  prices?: { productId: string; unitPrice: number }[]; // priceChanged
  over?: number; // overLimit
};

/** T-SAL-3: Pay on the quick sale screen. The whole cart comes in one go;
 * then the receipt opens. Sending it again can't sell twice (same id). */
export async function quickSaleAction(
  _prev: QuickSaleState,
  formData: FormData,
): Promise<QuickSaleState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  const { shopId } = context;
  if (formIsForAnotherShop(formData, shopId))
    return { formError: "shopChanged" };
  const read = readQuickSale(formData);
  if (!read.ok) return { formError: read.error };

  let result: QuickSaleResult;
  try {
    result = await new SupabaseSalesRepository(await createClient()).quickSale(
      shopId,
      read.input,
    );
  } catch (error) {
    console.error("quickSaleAction failed", error);
    return { formError: "generic" };
  }
  if (!result.ok) {
    const { error, ...details } = result;
    return { formError: error, ...details };
  }
  await stockChanged(shopId, result.id);
  revalidatePath("/app/sales");
  redirect(`/app/sales/${result.id}/receipt`);
}

/** T-SAL-5: the quick sale's cart has a discount over 20%, and this isn't the
 * owner: save it as a quotation, and confirm that. So it's an order that waits
 * for the owner; it opens. Sending it again can't make a second one. */
export async function askOwnerAction(
  _prev: QuickSaleState,
  formData: FormData,
): Promise<QuickSaleState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  const { shopId } = context;
  if (formIsForAnotherShop(formData, shopId))
    return { formError: "shopChanged" };
  const read = readQuickSale(formData);
  if (!read.ok) return { formError: read.error };
  const { id, lines, discountPct, contactId } = read.input;
  if (!contactId) return { formError: "contactRequired" };

  let orderId: string | undefined;
  try {
    const repo = new SupabaseSalesRepository(await createClient());
    const quotation = { id, contactId, lines, discountPct };
    const saved = await repo.saveQuotation(shopId, quotation);
    if (saved.ok) {
      const made = await repo.confirm(shopId, id);
      if (!made.ok) {
        const { error, ...details } = made;
        return { formError: error, ...details };
      }
      orderId = made.id;
    } else if (saved.error === "locked") {
      // Sent before, and the answer got lost: open that order.
      const sent = await repo.get(shopId, id);
      orderId = sent?.related.findLast((r) => r.type === "order")?.id;
      if (!orderId) return { formError: "illegalMove" };
    } else return { formError: saved.error };
  } catch (error) {
    console.error("askOwnerAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath("/app/sales");
  redirect(`/app/sales/${orderId}`);
}

const decisionSchema = z.object({
  id: z.uuid(),
  answer: z.enum(["approve", "reject"]),
});

/** T-SAL-5: the owner's answer to a discount over 20%. The database checks
 * that it's the owner, and the stock. */
export async function decideDiscountAction(
  _prev: StepFormState,
  formData: FormData,
): Promise<StepFormState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  if (!can(context.role, "discounts.approveOver20"))
    return { formError: "ownerOnly" };
  if (formIsForAnotherShop(formData, context.shopId))
    return { formError: "shopChanged" };
  const parsed = decisionSchema.safeParse({
    id: formData.get("id"),
    answer: formData.get("answer"),
  });
  if (!parsed.success) return { formError: "notFound" };
  try {
    const result = await new SupabaseSalesRepository(
      await createClient(),
    ).decideDiscount(
      context.shopId,
      parsed.data.id,
      parsed.data.answer === "approve",
    );
    if (!result.ok) {
      const { error, ...details } = result;
      return { formError: error, ...details };
    }
  } catch (error) {
    console.error("decideDiscountAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath("/app", "layout"); // the badge in the menu too
  return { done: true };
}

export type PaymentFormState = { formError?: string };

/** T-SAL-4: take money for an invoice. Sent again, it's saved once. */
export async function addPaymentAction(
  _prev: PaymentFormState,
  formData: FormData,
): Promise<PaymentFormState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  if (formIsForAnotherShop(formData, context.shopId))
    return { formError: "shopChanged" };
  const read = readInvoicePayment(formData);
  if (!read.ok) return { formError: read.error };
  try {
    const result = await new SupabaseSalesRepository(
      await createClient(),
    ).addPayment(context.shopId, read.input);
    if (!result.ok)
      return {
        // "locked" is about editing a quotation; here it was cancelled.
        formError: result.error === "locked" ? "paymentLocked" : result.error,
      };
  } catch (error) {
    console.error("addPaymentAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath(`/app/sales/${read.input.invoiceId}`);
  return {};
}

export type ReturnFormState = { formError?: string };

/** T-SAL-6: items of an invoice come back. Sent again, it's saved once. Then
 * the invoice opens. */
export async function returnItemsAction(
  _prev: ReturnFormState,
  formData: FormData,
): Promise<ReturnFormState> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return context;
  const { shopId } = context;
  if (formIsForAnotherShop(formData, shopId))
    return { formError: "shopChanged" };
  const read = readReturn(formData);
  if (!read.ok) return { formError: read.error };
  const { invoiceId } = read.input;
  try {
    const result = await new SupabaseSalesRepository(
      await createClient(),
    ).returnItems(shopId, read.input);
    if (!result.ok) {
      // Somebody returned, paid or cancelled meanwhile: the form gets the
      // invoice as it is now.
      revalidatePath(`/app/sales/${invoiceId}`, "layout");
      return {
        formError:
          result.error === "tooManyReturned"
            ? "refundChanged"
            : // "locked" is about editing a quotation.
              result.error === "locked"
              ? "returnLocked"
              : result.error,
      };
    }
  } catch (error) {
    console.error("returnItemsAction failed", error);
    return { formError: "generic" };
  }
  await stockChanged(shopId, invoiceId);
  revalidatePath(`/app/sales/${invoiceId}`);
  redirect(`/app/sales/${invoiceId}`);
}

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

  let result: NextResult | SalesResult;
  try {
    const repo = new SupabaseSalesRepository(await createClient());
    // Only says the warning was seen: the database checks the role.
    const overLimitOk = formData.get("overLimitOk") === "yes";
    if (step === "invoice")
      result = await repo.invoice(shopId, id, { overLimitOk });
    else result = await repo[step](shopId, id);
  } catch (error) {
    console.error("moveSaleAction failed", error);
    return { formError: "generic" };
  }
  if (!result.ok) {
    const { error, ...details } = result;
    return { formError: error, ...details };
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
    console.error("sales: events failed", error);
  }
}

// ---------------------------------------------------------------------------
// The search boxes of the quotation form and the quick sale. Only reads.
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
  available?: number; // only for the quick sale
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

/** withStock: also how many can still be sold (T-SAL-3). */
export async function findProductsAction(
  text: unknown,
  withStock?: unknown,
): Promise<Found<FoundProduct>> {
  await requireUser();
  const context = await salesContext();
  if ("formError" in context) return { ok: false, error: context.formError! };
  const query = searchParam.parse(text);
  try {
    const supabase = await createClient();
    const repo = new SupabaseProductRepository(supabase);
    // Only what the form shows.
    const found = async (products: Product[]): Promise<FoundProduct[]> => {
      const levels =
        withStock === true
          ? await new SupabaseStockRepository(supabase).levels(
              context.shopId,
              products.map((p) => p.id),
            )
          : null;
      return products.map(({ id, nameAr, nameEn, unit, salePrice }) => ({
        id,
        nameAr,
        nameEn,
        unit,
        salePrice,
        ...(levels && { available: levels.get(id)?.available ?? 0 }),
      }));
    };
    const scanned = await new ProductService(repo).findByBarcode(
      context.shopId,
      query,
    );
    // An archived product keeps its barcode, but isn't for sale.
    if (scanned?.isActive)
      return { ok: true, items: await found([scanned]), exact: true };
    const { items } = await repo.search(context.shopId, {
      query,
      page: 1,
      pageSize: FOUND,
    });
    return { ok: true, items: await found(items) };
  } catch (error) {
    console.error("findProductsAction failed", error);
    return { ok: false, error: "searchFailed" };
  }
}
