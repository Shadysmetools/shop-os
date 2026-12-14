"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getMyMembership, requireUser } from "@/lib/auth";
import { requestEvents } from "@/lib/events/request-events";
import { can } from "@/lib/permissions";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { moneyDecimals } from "@/lib/pricing";
import { addCategory } from "@/lib/products/category-form";
import { saveProduct } from "@/lib/products/product-form";
import { ProductService } from "@/lib/products/product-service";
import { SupabaseCategoryRepository } from "@/lib/products/supabase-category-repository";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { createClient } from "@/lib/supabase/server";

// Server Actions for the add/edit product form and "Add category" (T-INV-2). Runs with the
// user's own session, so RLS (owner/manager write, own shop only) is the
// real check; can() just gives a clear message first. Errors come back as
// keys under Products.errors.

export type ProductFormState = {
  errors?: Record<string, string>; // field -> key
  formError?: string;
};

export async function saveProductAction(
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "products.manage")) {
    return { formError: "notAllowed" };
  }
  // T-ACC-15: the page was opened for another shop (switched in another tab).
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };
  // Editing sends the product's id in a hidden field; adding sends none.
  const id = String(formData.get("id") ?? "") || undefined;

  const service = new ProductService(
    new SupabaseProductRepository(await createClient()),
  );
  let result;
  try {
    result = await saveProduct(
      service,
      membership.shop.id,
      formData,
      moneyDecimals(membership.shop.currency),
      id,
    );
  } catch (error) {
    // Not an expected problem (an outage, or the role changed meanwhile and
    // the database said no): a general message, nothing saved. Logged, so
    // it shows in the Vercel logs instead of vanishing.
    console.error("saveProductAction failed", error);
    return { formError: "generic" };
  }
  if (!result.ok) {
    const { form, ...errors } = result.errors;
    return form ? { formError: form } : { errors };
  }

  // T-INV-4: min stock may have changed, so the low-stock check reruns.
  // The product is already saved: if the events fail, log it and go on.
  try {
    await (
      await requestEvents()
    ).publish("product.saved", {
      shopId: membership.shop.id,
      productId: result.product.id,
    });
  } catch (error) {
    console.error("saveProductAction: events failed", error);
  }

  revalidatePath("/app/products");
  redirect("/app/products");
}

export type CategoryFormState = {
  errors?: Record<string, string>; // field -> key under Products.errors
  formError?: string;
  added?: string; // the name just added
};

// "Add category" (T-INV-2, INV-2). Owner and manager, like products. Stays
// on the page, so you can add several in a row.
export async function addCategoryAction(
  _prev: CategoryFormState,
  formData: FormData,
): Promise<CategoryFormState> {
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "products.manage")) {
    return { formError: "notAllowed" };
  }
  // T-ACC-15: the page was opened for another shop (switched in another tab).
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };

  let result;
  try {
    result = await addCategory(
      new SupabaseCategoryRepository(await createClient()),
      membership.shop.id,
      formData,
    );
  } catch (error) {
    console.error("addCategoryAction failed", error);
    return { formError: "generic" };
  }
  if (!result.ok) return { errors: result.errors };

  revalidatePath("/app/products/categories");
  return { added: result.category.name };
}
