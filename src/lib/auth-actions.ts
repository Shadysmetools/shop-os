"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import {
  fieldErrors,
  forgotPasswordSchema,
  logInSchema,
  resetPasswordSchema,
  signUpSchema,
} from "@/lib/validation/auth";
import {
  signUpErrorKey,
  updatePasswordErrorKey,
} from "@/lib/validation/auth-errors";

// Server Actions for the sign-up and log-in forms. They check the input again
// with zod (the browser check can be skipped by anyone), then talk to Supabase
// Auth with the user's own cookies. Errors come back as translation keys.

export type AuthFormState = {
  errors?: Record<string, string>; // field -> key under Auth.errors
  formError?: string; // key under Auth.errors, shown above the button
  notice?: "checkEmail" | "resetSent";
  values?: Record<string, string>; // what the user typed, minus the password
};

function readForm(formData: FormData, fields: string[]) {
  return Object.fromEntries(
    fields.map((f) => [f, String(formData.get(f) ?? "")]),
  );
}

export async function signUpAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const input = readForm(formData, [
    "fullName",
    "shopName",
    "email",
    "password",
  ]);
  // Sent back so the form keeps what was typed. Never the password.
  const values = {
    fullName: input.fullName,
    shopName: input.shopName,
    email: input.email,
  };

  const parsed = signUpSchema.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed), values };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    // Read by the database trigger that creates the shop and the owner
    // membership in the same transaction as the user (migration
    // create_shop_on_signup).
    options: {
      data: {
        full_name: parsed.data.fullName,
        shop_name: parsed.data.shopName,
      },
    },
  });

  if (error) {
    // Our own message for each known code; anything else stays generic.
    const { field, key } = signUpErrorKey(error.code);
    return field
      ? { errors: { [field]: key }, values }
      : { formError: key, values };
  }
  // With email confirmation on, Supabase hides "already registered" by
  // returning a user without identities.
  if (data.user && data.user.identities?.length === 0) {
    return { formError: "emailTaken", values };
  }
  // Email confirmation on (staging/production): no session until confirmed.
  if (!data.session) return { notice: "checkEmail", values };

  redirect("/app");
}

export async function logInAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const input = readForm(formData, ["email", "password"]);
  const values = { email: input.email };

  const parsed = logInSchema.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    // Right password but the email isn't confirmed yet (staging/production).
    if (error.code === "email_not_confirmed") {
      return { formError: "emailNotConfirmed", values };
    }
    // Same message for a wrong email and a wrong password: never tell a
    // stranger which accounts exist.
    return { formError: "wrongCredentials", values };
  }

  redirect("/app");
}

// T-ACC-8, step 1 (/forgot-password): email a reset link. The link comes
// from supabase/templates/recovery.html and goes through /auth/confirm.
export async function requestPasswordResetAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const input = readForm(formData, ["email"]);
  const values = { email: input.email };

  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed), values };

  const supabase = await createClient();
  // We never look at the answer: an unknown email, a refused address or a
  // rate limit all get the same message, so this form can't be used to find
  // out which emails have an account.
  await supabase.auth.resetPasswordForEmail(parsed.data.email);
  return { notice: "resetSent", values };
}

// T-ACC-8, step 2 (/reset-password): the reset link has logged the user in,
// so they can set a new password for their own account.
export async function updatePasswordAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const input = readForm(formData, ["password"]);

  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) return { errors: fieldErrors(parsed) };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  if (error) return { formError: updatePasswordErrorKey(error.code) };

  // Log out every OTHER device: if someone else knew the old password,
  // they lose access now. This device stays logged in.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/app");
}

export async function logOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
