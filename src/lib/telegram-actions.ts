"use server";

import { revalidatePath } from "next/cache";

import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";

// T-AI-2: Settings → Telegram. Both run with the owner's own session: the
// database functions check "owner of this shop" themselves; can() just
// gives a clear message first. Always the OPEN shop, never one from the form.

export type TelegramFormState = {
  formError?: "notAllowed" | "shopChanged" | "generic";
  code?: string;
  unlinked?: boolean;
};

async function openShopAsOwner(formData: FormData) {
  const membership = await getMyMembership().catch(() => "failed" as const);
  if (membership === "failed") return "generic" as const;
  if (!membership || !can(membership.role, "settings.manage"))
    return "notAllowed" as const;
  // A page left open from before a shop switch in another tab.
  if (formIsForAnotherShop(formData, membership.shop.id))
    return "shopChanged" as const;
  return membership.shop.id;
}

/** "Link Telegram": a new 6-digit code (the previous one stops working). */
export async function linkTelegramAction(
  _prev: TelegramFormState,
  formData: FormData,
): Promise<TelegramFormState> {
  await requireUser();
  const shopId = await openShopAsOwner(formData);
  if (
    shopId === "generic" ||
    shopId === "notAllowed" ||
    shopId === "shopChanged"
  )
    return { formError: shopId };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_telegram_link_code", {
    p_shop_id: shopId,
  });
  const code = (data as { code: string }[] | null)?.[0]?.code;
  if (error || !code) {
    console.error("create_telegram_link_code failed", error?.code);
    return { formError: error?.code === "42501" ? "notAllowed" : "generic" };
  }
  // The bot may have linked an earlier code meanwhile: read the page again.
  revalidatePath("/app/settings/telegram");
  return { code };
}

/** "Unlink": the bot stops answering for this shop until a new link. */
export async function unlinkTelegramAction(
  _prev: TelegramFormState,
  formData: FormData,
): Promise<TelegramFormState> {
  await requireUser();
  const shopId = await openShopAsOwner(formData);
  if (
    shopId === "generic" ||
    shopId === "notAllowed" ||
    shopId === "shopChanged"
  )
    return { formError: shopId };
  const supabase = await createClient();
  const { error } = await supabase.rpc("unlink_telegram", {
    p_shop_id: shopId,
  });
  if (error) {
    console.error("unlink_telegram failed", error.code);
    return { formError: error.code === "42501" ? "notAllowed" : "generic" };
  }
  revalidatePath("/app/settings/telegram");
  return { unlinked: true };
}
