"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import type { AuthFormState } from "@/lib/auth-actions";
import { enabledProviders, oauthFrom } from "@/lib/oauth";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors, shopNameSchema } from "@/lib/validation/auth";

// T-ACC-9 (#76): sign up and log in with Google (later Facebook, Apple).
// The rules are in oauth.ts; the way back from Google is
// src/app/auth/callback/route.ts.

/**
 * "Continue with Google". A plain form posts here, so it also works before
 * the page is ready (T-ACC-17). Supabase gives the address of Google's
 * screen; the browser goes there and comes back to /auth/callback, which
 * finishes the login. `from` = the page the button was on, for messages.
 */
export async function continueWithProviderAction(formData: FormData) {
  const from = oauthFrom(formData.get("from"));
  const failed = `/${from}?oauth=oauthFailed`;
  const provider = enabledProviders().find(
    (p) => p === formData.get("provider"),
  );
  // The way back must be this site: the address the form was sent from.
  const origin = (await headers()).get("origin");
  if (!provider || !origin) redirect(failed);

  let url: string | null = null;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${origin}/auth/callback?from=${from}` },
    });
    if (error) console.error("signInWithOAuth failed", error.code);
    else url = data.url;
  } catch (e) {
    console.error("signInWithOAuth failed", e instanceof Error ? e.name : "?");
  }
  // redirect() works by throwing: outside the try.
  redirect(url ?? failed);
}

/**
 * /welcome: a first Google sign-in has no shop yet (Google sends no shop
 * name). Creates the shop with me as owner (DB create_my_shop: all or
 * nothing, only if I have no shop), then opens it.
 */
export async function createMyShopAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const values = { shopName: String(formData.get("shopName") ?? "") };
  const parsed = shopNameSchema.safeParse(values);
  if (!parsed.success) return { errors: fieldErrors(parsed), values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_my_shop", {
    p_name: parsed.data.shopName,
  });
  // P0001: I already have a shop (another tab was quicker). Open it.
  if (error && error.code !== "P0001") {
    console.error("create_my_shop failed", error.code);
    return { formError: "generic", values };
  }
  redirect("/app");
}
