"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { fieldErrors, logInSchema, signUpSchema } from "@/lib/validation/auth";

// Server Actions for the sign-up and log-in forms. They check the input again
// with zod (the browser check can be skipped by anyone), then talk to Supabase
// Auth with the user's own cookies. Errors come back as translation keys.

export type AuthFormState = {
  errors?: Record<string, string>; // field -> key under Auth.errors
  formError?: string; // key under Auth.errors, shown above the button
  notice?: "checkEmail";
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
    // Never show Supabase's own text: it can be English-only or too detailed.
    // Supabase Auth uses either code for "this email is already registered".
    const taken =
      error.code === "user_already_exists" || error.code === "email_exists";
    return { formError: taken ? "emailTaken" : "generic", values };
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

export async function logOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
