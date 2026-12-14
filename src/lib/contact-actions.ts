"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getMyMembership, requireUser } from "@/lib/auth";
import { saveContact, typedValues } from "@/lib/contacts/contact-form";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";

// Server Action for the add/edit contact form (T-CON-2). Runs with the
// user's own session, so RLS (members of the shop) and the database's
// credit-limit rule (owner/manager) are the real checks. Errors come back as
// keys under Contacts.errors.

export type ContactFormState = {
  errors?: Record<string, string>; // field -> key
  formError?: string;
  values?: Record<string, string>; // what was typed (T-ACC-17)
};

export async function saveContactAction(
  _prev: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  // The same check as the pages. The proxy normally stops a logged-out
  // person earlier; it must not be the only check.
  await requireUser();
  const values = typedValues(formData);
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic", values };
  if (!membership || !can(membership.role, "contacts.manage"))
    return { formError: "notAllowed", values };
  // T-ACC-15: the page was opened for another shop (switched in another tab).
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged", values };
  // Editing sends the contact's id in a hidden field; adding sends none.
  const id = String(formData.get("id") ?? "") || undefined;

  let result;
  try {
    result = await saveContact(
      new SupabaseContactRepository(await createClient()),
      membership.shop.id,
      formData,
      moneyDecimals(membership.shop.currency),
      id,
    );
  } catch (error) {
    console.error("saveContactAction failed", error);
    return { formError: "generic", values };
  }
  if (!result.ok) {
    const { form, ...errors } = result.errors;
    return form ? { formError: form, values } : { errors, values };
  }

  revalidatePath("/app/contacts");
  // Their page shows what was saved, the phone number too.
  redirect(`/app/contacts/${result.contact.id}`);
}
