"use server";

import { revalidatePath } from "next/cache";

import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/lib/validation/auth";
import { logoRules, settingsSchema } from "@/lib/validation/settings";

// Save shop settings (T-ACC-7). Runs with the owner's own session, so RLS
// (owner only, allowed columns only) and Storage RLS (own shop folder only)
// are the real checks; can() just gives a clear message first.

export type SettingsFormState = {
  errors?: Record<string, string>; // field -> key under Settings.errors
  formError?: string;
  saved?: boolean;
};

export async function saveSettingsAction(
  _prev: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "settings.manage")) {
    return { formError: "notAllowed" };
  }
  // T-ACC-15: the page was opened for another shop (switched in another tab).
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };
  const shopId = membership.shop.id;

  const parsed = settingsSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    currency: String(formData.get("currency") ?? ""),
    language: String(formData.get("language") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    address: String(formData.get("address") ?? ""),
  });
  if (!parsed.success) return { errors: fieldErrors(parsed) };

  const supabase = await createClient();
  const changes: Record<string, string | null> = { ...parsed.data };

  // A new logo, if one was picked. Path <shop_id>/logo (PRD 01): Storage
  // RLS checks that first folder; the bucket checks size and type again.
  const logo = formData.get("logo");
  if (logo instanceof File && logo.size > 0) {
    const problem = logoRules.check(logo);
    if (problem) return { errors: { logo: problem } };

    const path = `${shopId}/logo`;
    const { error } = await supabase.storage
      .from("shop-logos")
      .upload(path, logo, { upsert: true, contentType: logo.type });
    if (error) return { formError: "logoFailed" };
    changes.logo_url = path;
  }

  const { error } = await supabase
    .from("shops")
    .update(changes)
    .eq("id", shopId);
  if (error) return { formError: "generic" };

  // The header (shop name) and the language default use these settings.
  revalidatePath("/app", "layout");
  return { saved: true };
}
