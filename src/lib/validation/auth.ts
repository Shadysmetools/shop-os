import { z } from "zod";

// One schema per form, used twice: in the browser for instant feedback, and
// again in the Server Action, which is the check that really counts (Week 1
// doc 11: validate every input on the server, even if the form checked it).
// Each message is a translation key under Auth.errors in messages/*.json.

const email = z
  .string()
  .trim()
  .pipe(z.email({ error: "emailInvalid" }));

export const signUpSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, { error: "fullNameRequired" })
    .max(100, { error: "fullNameTooLong" }),
  // Same 1-100 rule as the shops table check (the database's last defence).
  shopName: z
    .string()
    .trim()
    .min(1, { error: "shopNameRequired" })
    .max(100, { error: "shopNameTooLong" }),
  email,
  // 72 is the most Supabase Auth (bcrypt) can use.
  password: z
    .string()
    .min(8, { error: "passwordTooShort" })
    .max(72, { error: "passwordTooLong" }),
});

export const logInSchema = z.object({
  email,
  password: z.string().min(1, { error: "passwordRequired" }),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type LogInInput = z.infer<typeof logInSchema>;

/** The first error key per field, e.g. { password: "passwordTooShort" }. */
export function fieldErrors(
  result: z.ZodSafeParseResult<unknown>,
): Record<string, string> {
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0]);
    errors[field] ??= issue.message;
  }
  return errors;
}
