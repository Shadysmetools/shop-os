"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getMyMemberships, requireUser } from "@/lib/auth";
import { setActiveShop } from "@/lib/shop/active-shop";

// T-ACC-15: open another of my shops (the "Choose a shop" page and the
// header switcher). Only a shop I belong to right now can be chosen; it is
// remembered in an http-only cookie, and home opens in that shop.
export async function chooseShopAction(formData: FormData) {
  await requireUser();
  const shopId = z.uuid().safeParse(formData.get("shopId"));
  const mine = (await getMyMemberships()).some(
    (m) => shopId.success && m.shop.id === shopId.data,
  );
  if (shopId.success && mine) {
    await setActiveShop(shopId.data);
    // The header, menu and language come from the open shop.
    revalidatePath("/app", "layout");
  }
  redirect("/app");
}
