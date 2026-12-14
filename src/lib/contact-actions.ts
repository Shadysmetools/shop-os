"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getMyMembership, requireUser } from "@/lib/auth";
import { saveContact, typedValues } from "@/lib/contacts/contact-form";
import { saveOpening } from "@/lib/contacts/ledger/opening-form";
import { SupabaseContactLedgerRepository } from "@/lib/contacts/ledger/supabase-contact-ledger-repository";
import { SupabaseContactNoteRepository } from "@/lib/contacts/notes/supabase-contact-note-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/lib/validation/auth";
import { noteSchema } from "@/lib/validation/contacts";

// Server Actions for a contact: the add/edit form (T-CON-2), the opening
// balance (T-CON-4) and notes (T-CON-5, at the end). Runs with the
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
  // Logged out while the form was open: go to log in.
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

/** Set or fix the opening balance. The database function is the real check. */
export async function saveOpeningBalanceAction(
  _prev: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  await requireUser();
  const values = {
    direction: String(formData.get("direction") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    before: String(formData.get("before") ?? ""),
  };
  const membership = await getMyMembership().catch(() => "failed" as const);
  if (membership === "failed") return { formError: "generic", values };
  if (!membership || !can(membership.role, "contacts.openingBalance"))
    return { formError: "notAllowed", values };
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged", values };
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { formError: "notFound", values };

  let result;
  try {
    result = await saveOpening(
      new SupabaseContactLedgerRepository(await createClient()),
      membership.shop.id,
      id.data,
      formData,
      moneyDecimals(membership.shop.currency),
    );
  } catch (error) {
    console.error("saveOpeningBalanceAction failed", error);
    return { formError: "generic", values };
  }
  if (!result.ok) {
    const { form, ...errors } = result.errors;
    return form ? { formError: form, values } : { errors, values };
  }

  revalidatePath("/app/contacts");
  redirect(`/app/contacts/${id.data}`);
}

export type NoteFormState = {
  errors?: Record<string, string>; // field -> key
  formError?: string;
  saved?: true;
};

/** The checks both note actions start with: my open shop and the contact. */
async function noteContext(formData: FormData) {
  const membership = await getMyMembership().catch(() => "failed" as const);
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "contacts.manage"))
    return { formError: "notAllowed" };
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };
  const contactId = z.uuid().safeParse(formData.get("contactId"));
  if (!contactId.success) return { formError: "notFound" };
  return { shopId: membership.shop.id, contactId: contactId.data };
}

/** Add a note to a contact (T-CON-5). Every role. */
export async function addNoteAction(
  _prev: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  await requireUser();
  const context = await noteContext(formData);
  if ("formError" in context) return context;
  const { shopId, contactId } = context;
  const parsed = noteSchema.safeParse({
    body: String(formData.get("body") ?? ""),
  });
  if (!parsed.success) return { errors: fieldErrors(parsed) };

  try {
    const result = await new SupabaseContactNoteRepository(
      await createClient(),
    ).add(shopId, contactId, parsed.data.body);
    if (!result.ok) return { formError: result.error };
  } catch (error) {
    console.error("addNoteAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath(`/app/contacts/${contactId}`);
  return { saved: true };
}

/** Delete a note: my own, or any for an owner or manager. RLS is the real
 * check; a note it doesn't let me delete comes back as "not deleted". */
export async function deleteNoteAction(
  _prev: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  await requireUser();
  const context = await noteContext(formData);
  if ("formError" in context) return context;
  const { shopId, contactId } = context;
  const noteId = z.uuid().safeParse(formData.get("noteId"));
  if (!noteId.success) return { formError: "notFound" };

  try {
    const result = await new SupabaseContactNoteRepository(
      await createClient(),
    ).remove(shopId, noteId.data);
    if (!result.ok) return { formError: result.error };
  } catch (error) {
    console.error("deleteNoteAction failed", error);
    return { formError: "generic" };
  }
  revalidatePath(`/app/contacts/${contactId}`);
  return { saved: true };
}
