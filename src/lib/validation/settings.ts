import { z } from "zod";

import { currencies } from "@/lib/format-money";

// Shop settings form (T-ACC-7), checked in the browser and again in the
// Server Action. Same limits as the database checks on public.shops.
// Messages are keys under Settings.errors.

const optionalText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, { error: tooLong })
    .transform((value) => (value === "" ? null : value));

export const settingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "nameRequired" })
    .max(100, { error: "nameTooLong" }),
  currency: z.enum(currencies, { error: "currencyInvalid" }),
  language: z.enum(["ar", "en"], { error: "languageInvalid" }),
  phone: optionalText(20, "phoneTooLong"),
  address: optionalText(200, "addressTooLong"),
});

export type SettingsInput = z.infer<typeof settingsSchema>;

/**
 * Logo rules (PRD 01: "Logo must be under 2 MB", PNG/JPG/WebP only).
 * Storage enforces the same on the bucket; this gives a clear message first.
 */
export const logoRules = {
  maxBytes: 2 * 1024 * 1024,
  types: ["image/png", "image/jpeg", "image/webp"],
  check(file: { type: string; size: number }): string | null {
    if (!logoRules.types.includes(file.type)) return "logoType";
    if (file.size > logoRules.maxBytes) return "logoTooBig";
    return null;
  },
};
