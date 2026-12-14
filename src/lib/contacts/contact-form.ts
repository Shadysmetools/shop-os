import { parseMoney } from "@/lib/pricing";
import { fieldErrors } from "@/lib/validation/auth";
import { contactInputSchema } from "@/lib/validation/contacts";

import type {
  Contact,
  ContactChanges,
  ContactInput,
  ContactRepository,
} from "./contact-repository";

// T-CON-2: the add/edit contact form → ContactRepository. Kept out of the
// Server Action file so it can be tested with the in-memory fake. The form
// in the browser uses readContactForm too, for instant messages.

type FormInput = Omit<ContactInput, "creditLimit"> & {
  creditLimit?: number | null; // undefined = the form didn't have it
};
type Read =
  | { ok: true; input: FormInput }
  | { ok: false; errors: Record<string, string> };

export type SaveContactResult =
  | { ok: true; contact: Contact }
  | { ok: false; errors: Record<string, string> };

/** The form's fields. On edit, each also has a hidden "before.<field>". */
export const contactFields = [
  "name",
  "phone",
  "type",
  "email",
  "address",
  "taxId",
  "creditLimit",
] as const;

/** What was typed, to show again when the form comes back with an error. */
export function typedValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of contactFields)
    for (const key of [field, `before.${field}`]) {
      const value = formData.get(key);
      if (typeof value === "string") values[key] = value;
    }
  return values;
}

// Only what I changed is saved: if the page was open for a while, the rest
// may have been changed by someone else.
function onlyChanged(input: FormInput, formData: FormData): ContactChanges {
  const same = (field: string) =>
    formData.has(`before.${field}`) &&
    formData.get(`before.${field}`) === formData.get(field);
  return Object.fromEntries(
    Object.entries(input).filter(([field]) => !same(field)),
  );
}

export function readContactForm(formData: FormData, decimals: number): Read {
  const value = (key: string) => String(formData.get(key) ?? "");
  const parsed = contactInputSchema.safeParse({
    name: value("name"),
    phone: value("phone"),
    type: formData.get("type") ?? "customer",
    email: value("email"),
    address: value("address"),
    taxId: value("taxId"),
  });
  const errors = fieldErrors(parsed);

  // Typed in pounds, saved in piastres. Empty = no limit (parseMoney alone
  // would say 0, which means "no credit"). A cashier's form doesn't have it.
  let creditLimit: number | null | undefined;
  if (formData.has("creditLimit")) {
    const typed = value("creditLimit").trim();
    creditLimit = typed === "" ? null : parseMoney(typed, decimals);
    if (typed !== "" && creditLimit === null)
      errors.creditLimit = "creditLimitInvalid";
  }

  return parsed.success && !errors.creditLimit
    ? { ok: true, input: { ...parsed.data, creditLimit } }
    : { ok: false, errors };
}

/**
 * Add (no id) or edit (id) a contact from the form. Errors come back per
 * field as keys under Contacts.errors; "form" is for the whole form.
 */
export async function saveContact(
  repo: ContactRepository,
  shopId: string,
  formData: FormData,
  decimals: number,
  id?: string,
): Promise<SaveContactResult> {
  const read = readContactForm(formData, decimals);
  if (!read.ok) return read;
  const result = id
    ? await repo.update(shopId, id, onlyChanged(read.input, formData))
    : await repo.create(shopId, {
        ...read.input,
        creditLimit: read.input.creditLimit ?? null,
      });
  if (result.ok) return result;
  const onPhone =
    result.error === "phoneTaken" || result.error === "phoneInvalid";
  return { ok: false, errors: { [onPhone ? "phone" : "form"]: result.error } };
}
