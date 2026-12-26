import { z } from "zod";

import { contactTypes } from "@/lib/contacts/contact-repository";
import { normalizePhone } from "@/lib/contacts/normalize-phone";
import {
  firstValue,
  pageParam,
  searchParam,
  withoutInvisible,
} from "@/lib/validation/products";

// T-CON-2: the contact rules, the same as the database's checks (migration
// create_contacts), so the user gets a clear message instead of a database
// error. Each message is a key under Contacts.errors in messages/*.json.

const text = z.string().transform((value) => withoutInvisible(value).trim());

// Optional: an empty box is saved as "none" (null).
const optionalText = (max: number, tooLong: string) =>
  text
    .pipe(z.string().max(max, { error: tooLong }))
    .transform((value) => value || null);

export const contactInputSchema = z.object({
  name: text.pipe(
    z
      .string()
      .min(1, { error: "nameRequired" })
      .max(200, { error: "nameTooLong" }),
  ),
  // Stays as typed: the repository saves it in +20 format.
  phone: text.pipe(
    z
      .string()
      .min(1, { error: "phoneRequired" })
      .refine((phone) => normalizePhone(phone) !== null, {
        error: "phoneInvalid",
      }),
  ),
  type: z.enum(contactTypes, { error: "typeInvalid" }),
  email: text.pipe(
    z.union(
      [
        z.literal("").transform(() => null),
        z.email({ error: "emailInvalid" }).max(254, { error: "emailInvalid" }),
      ],
      { error: "emailInvalid" },
    ),
  ),
  address: optionalText(200, "addressTooLong"),
  taxId: optionalText(50, "taxIdTooLong"),
});

// The list's address: ?type=customer|supplier|owing|owed&q=&page=. Anyone can
// type anything there, so a bad value just falls back to everyone, page 1.
// owing = "Who owes me" (T-CON-4), owed = "Suppliers I owe" (T-PUR-4).
export const CONTACT_PAGE_SIZE = 25;

export const contactSearchSchema = z.object({
  type: z.preprocess(
    firstValue,
    z.enum(["customer", "supplier", "owing", "owed"]).nullable().catch(null),
  ),
  q: searchParam,
  page: pageParam,
});

// A note on a contact (T-CON-5). Same length as the database.
export const noteSchema = z.object({
  body: text.pipe(
    z
      .string()
      .min(1, { error: "noteRequired" })
      .max(300, { error: "noteTooLong" }),
  ),
});

// A supplier's page, ?tab= (T-PUR-4): what is under the notes.
export const supplierTabs = ["statement", "bills", "payments"] as const;
export const supplierTabParam = z.preprocess(
  firstValue,
  z.enum(supplierTabs).catch("statement"),
);

// The contact page's ?notes=: how many notes to show ("Load more" asks for
// 50 more). Anyone can type anything there: a bad value falls back to 50.
export const NOTES_STEP = 50;
export const NOTES_MAX = 500; // same as contact_notes_list
export const notesShownParam = z.preprocess(
  (value) => Number(firstValue(value)),
  z.int().min(NOTES_STEP).max(NOTES_MAX).catch(NOTES_STEP),
);
