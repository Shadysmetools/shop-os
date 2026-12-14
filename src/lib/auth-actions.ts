"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getUser, isVerified } from "@/lib/auth";
import { guardRepeatSignUp } from "@/lib/signup-guard";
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
import {
  clearPendingEmail,
  setPendingEmail,
} from "@/lib/verify-email/pending-cookie";

type SupabaseAuth = Awaited<ReturnType<typeof createClient>>["auth"];

// Server Actions for the sign-up and log-in forms. They check the input again
// with zod (the browser check can be skipped by anyone), then talk to Supabase
// Auth with the user's own cookies. Errors come back as translation keys.

export type AuthFormState = {
  errors?: Record<string, string>; // field -> key under Auth.errors
  formError?: string; // key under Auth.errors, shown above the button
  notice?: "resetSent";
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
  // Logged in from another tab while this form was open: open my shop, don't
  // make a second account. (Can't tell because of an outage? Go on.)
  const user = await getUser().catch(() => null);
  if (user && isVerified(user)) redirect("/app");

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

  // The backup link in the confirmation email comes back to /app on this
  // site (supabase/templates/confirmation.html uses it as `next`).
  const origin = (await headers()).get("origin");
  // T-ACC-17: anything that throws here (Supabase unreachable, a bad
  // response) must come back as a message. An uncaught error left the form
  // looking like nothing happened. redirect() is called outside the try:
  // it works by throwing.
  let data: Awaited<ReturnType<SupabaseAuth["signUp"]>>["data"];
  try {
    const supabase = await createClient();
    const result = await supabase.auth.signUp({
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
        ...(origin && { emailRedirectTo: `${origin}/app` }),
      },
    });
    if (result.error) {
      // Our own message for each known code; anything else stays generic.
      const { field, key } = signUpErrorKey(result.error.code);
      return field
        ? { errors: { [field]: key }, values }
        : { formError: key, values };
    }
    data = result.data;
  } catch (e) {
    console.error("signUp failed", e instanceof Error ? e.name : "unknown");
    return { formError: "generic", values };
  }
  // With email confirmation on, Supabase hides "already registered" by
  // returning a user without identities.
  if (data.user && data.user.identities?.length === 0) {
    return { formError: "emailTaken", values };
  }
  // Email confirmation is on everywhere (T-ACC-12): no session until the
  // 6-digit code from the email is typed on /verify-email.
  if (!data.session) {
    // No user and no error: nothing was created, so no code went out.
    if (!data.user) return { formError: "generic", values };
    // T-ACC-13: if this email already had an unconfirmed account with a
    // different password (maybe someone else's), that password is wiped
    // now and this person chooses their own after the code. If the check
    // itself fails, play safe: make them choose a password after the code.
    const guard = await guardRepeatSignUp(
      parsed.data.email,
      parsed.data.password,
      data.user.id,
    ).catch(() => "notWiped" as const);
    await setPendingEmail({
      email: parsed.data.email,
      sentAt: Date.now(),
      ...(guard !== "theirs" && { choosePassword: true }),
    });
    redirect("/verify-email");
  }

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
    // Right password but the email isn't confirmed yet: send a fresh code
    // and open the code screen (T-ACC-12). Supabase only says this after
    // checking the password, so it tells a stranger nothing.
    if (error.code === "email_not_confirmed") {
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: parsed.data.email,
      });
      // Supabase's per-email wait means a code went out moments ago and
      // still works: open the code screen anyway. Any other refusal means
      // no email went out: say so here instead.
      if (resendError && resendError.code !== "over_email_send_rate_limit") {
        return { formError: "generic", values };
      }
      await setPendingEmail({ email: parsed.data.email, sentAt: Date.now() });
      redirect("/verify-email");
    }
    // Same message for a wrong email and a wrong password: never tell a
    // stranger which accounts exist.
    return { formError: "wrongCredentials", values };
  }

  // In: an old "waiting for a code" cookie has nothing left to do.
  await clearPendingEmail();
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
  // Or the proxy would send this browser to the code screen (T-ACC-12).
  await clearPendingEmail();
  redirect("/login");
}
