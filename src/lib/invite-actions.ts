"use server";

import { createClient as createPlainClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getMyMembership } from "@/lib/auth";
import {
  acceptInviteSchema,
  cancelInviteSchema,
  hashInviteToken,
  inviteSchema,
  newInviteToken,
} from "@/lib/invites";
import { can } from "@/lib/permissions";
import { setActiveShop, formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient, supabaseEnv } from "@/lib/supabase/server";
import { fieldErrors } from "@/lib/validation/auth";

// Server Actions for staff invites (T-ACC-6). Writes go through the owner's
// own session, so RLS (owners only) is the real check; can() just gives a
// clear message first. Errors come back as translation keys under Staff.errors.

export type InviteFormState = {
  errors?: Record<string, string>;
  formError?: string;
  sent?: string; // the email that was invited
};

export async function createInviteAction(
  _prev: InviteFormState,
  formData: FormData,
): Promise<InviteFormState> {
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "staff.manage")) {
    return { formError: "notAllowed" };
  }
  // T-ACC-15: the page was opened for another shop (switched in another tab).
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };

  const parsed = inviteSchema.safeParse({
    email: String(formData.get("email") ?? ""),
    role: String(formData.get("role") ?? ""),
  });
  if (!parsed.success) return { errors: fieldErrors(parsed) };

  const origin = (await headers()).get("origin");
  if (!origin) return { formError: "generic" };

  const token = newInviteToken();
  const supabase = await createClient();
  const { data: invite, error } = await supabase
    .from("invites")
    .insert({
      shop_id: membership.shop.id,
      email: parsed.data.email,
      role: parsed.data.role,
      token_hash: hashInviteToken(token),
    })
    .select("id")
    .single();
  if (error || !invite) return { formError: "generic" };

  // Email: Supabase Auth's magic link. It logs the invitee in (creating the
  // account if needed) and then opens /invite/<token>. A separate client with
  // no cookies, so nothing of the owner's own login is involved.
  const { url, key } = supabaseEnv();
  const mailer = createPlainClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: mailError } = await mailer.auth.signInWithOtp({
    email: parsed.data.email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${origin}/invite/${token}`,
    },
  });
  if (mailError) {
    // No email went out: don't leave an invite nobody can open.
    await supabase.from("invites").delete().eq("id", invite.id);
    return { formError: "emailFailed" };
  }

  revalidatePath("/app/staff");
  return { sent: parsed.data.email };
}

export async function cancelInviteAction(formData: FormData) {
  const parsed = cancelInviteSchema.safeParse({
    id: String(formData.get("id") ?? ""),
  });
  if (!parsed.success) return;
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "staff.manage")) return;
  const supabase = await createClient();
  // RLS lets only an owner of the invite's shop delete it. Someone who owns
  // two shops could delete either, so also: only in the OPEN shop (T-ACC-15).
  await supabase
    .from("invites")
    .delete()
    .eq("id", parsed.data.id)
    .eq("shop_id", membership.shop.id);
  revalidatePath("/app/staff");
}

export type AcceptState = { error?: string };

// The database function does every check in one transaction.
const acceptErrors: [RegExp, string][] = [
  [/already been used/, "used"],
  [/expired/, "expired"],
  [/another email/, "wrongEmail"],
  [/not found/, "notFound"],
  [/already a member/, "alreadyMember"],
];

export async function acceptInviteAction(
  _prev: AcceptState,
  formData: FormData,
): Promise<AcceptState> {
  const parsed = acceptInviteSchema.safeParse({
    token: String(formData.get("token") ?? ""),
  });
  // Not a token we could have made: no invite can match it.
  if (!parsed.success) return { error: "notFound" };
  const supabase = await createClient();
  const { data: shopId, error } = await supabase.rpc("accept_invite", {
    p_token: parsed.data.token,
  });
  if (error) {
    const match = acceptErrors.find(([pattern]) => pattern.test(error.message));
    return { error: match?.[1] ?? "generic" };
  }
  // T-ACC-15: open the shop just joined (someone may already have a shop
  // of their own; without this they'd land on "Choose a shop").
  if (typeof shopId === "string") await setActiveShop(shopId);
  redirect("/app");
}
