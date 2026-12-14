"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getMyMembership, requireUser } from "@/lib/auth";
import {
  acceptInviteSchema,
  cancelInviteSchema,
  hashInviteToken,
  inviteSchema,
  newInviteToken,
} from "@/lib/invites";
import { sendInviteEmail } from "@/lib/invite-email";
import { can } from "@/lib/permissions";
import { setActiveShop, formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";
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
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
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

  const result = await inviteAndEmail(
    await createClient(),
    membership.shop.id,
    parsed.data.email,
    parsed.data.role,
    origin,
  );
  if ("formError" in result) return result;
  revalidatePath("/app/staff");
  return { sent: parsed.data.email };
}

// Make an invite and send its email. The database refuses the 21st invite
// of the day for a shop (T-ACC-16). If no email went out, the invite is
// removed again: nobody could open it.
async function inviteAndEmail(
  supabase: Awaited<ReturnType<typeof createClient>>,
  shopId: string,
  email: string,
  role: string,
  origin: string,
): Promise<{ ok: true } | { formError: string }> {
  const token = newInviteToken();
  const { data: invite, error } = await supabase
    .from("invites")
    .insert({
      shop_id: shopId,
      email,
      role,
      token_hash: hashInviteToken(token),
    })
    .select("id")
    .single();
  if (error && /daily invite limit/i.test(error.message))
    return { formError: "dailyLimit" };
  if (error || !invite) return { formError: "generic" };

  if ((await sendInviteEmail(token, origin)) !== "sent") {
    await supabase.from("invites").delete().eq("id", invite.id);
    return { formError: "emailFailed" };
  }
  return { ok: true };
}

export type ResendState = { formError?: string; resent?: string };

// "Send again" on an expired invite (T-ACC-16): a new invite for the same
// email and role (new link, 7 more days; counts toward the daily limit),
// then the old one is removed.
export async function resendInviteAction(
  _prev: ResendState,
  formData: FormData,
): Promise<ResendState> {
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "staff.manage")) {
    return { formError: "notAllowed" };
  }
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };
  const parsed = cancelInviteSchema.safeParse({
    id: String(formData.get("id") ?? ""),
  });
  if (!parsed.success) return { formError: "notFound" };
  const origin = (await headers()).get("origin");
  if (!origin) return { formError: "generic" };

  const supabase = await createClient();
  const { data: old } = await supabase
    .from("invites")
    .select("email, role")
    .eq("id", parsed.data.id)
    .eq("shop_id", membership.shop.id)
    .is("accepted_at", null)
    .maybeSingle();
  if (!old) return { formError: "notFound" };

  const result = await inviteAndEmail(
    supabase,
    membership.shop.id,
    old.email,
    old.role,
    origin,
  );
  if ("formError" in result) return result;
  await supabase
    .from("invites")
    .delete()
    .eq("id", parsed.data.id)
    .eq("shop_id", membership.shop.id);
  revalidatePath("/app/staff");
  return { resent: old.email };
}

export type FreshLinkState = { sent?: boolean; error?: string };

// The invite email's login link lasts 10 minutes, the invite 7 days. Opened
// too late, the link lands on the invite page, which offers a fresh email
// (T-ACC-16). Holding the invite link is enough: the email only ever goes
// to the invited address, and only while the invite is still valid.
export async function sendFreshLinkAction(
  _prev: FreshLinkState,
  formData: FormData,
): Promise<FreshLinkState> {
  const parsed = acceptInviteSchema.safeParse({
    token: String(formData.get("token") ?? ""),
  });
  if (!parsed.success) return { error: "notFound" };
  const origin = (await headers()).get("origin");
  if (!origin) return { error: "generic" };
  const result = await sendInviteEmail(parsed.data.token, origin);
  return result === "sent" ? { sent: true } : { error: result };
}

export async function cancelInviteAction(formData: FormData) {
  await requireUser();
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
