"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getMyMembership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { saveProduct } from "@/lib/products/product-form";
import { ProductService } from "@/lib/products/product-service";
import { SupabaseProductRepository } from "@/lib/products/supabase-product-repository";
import { createClient } from "@/lib/supabase/server";

// Server Action for the add/edit product form (T-INV-2). Runs with the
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
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage")) {
    return { formError: "notAllowed" };
  }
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

  revalidatePath("/app/products");
  redirect("/app/products");
}
