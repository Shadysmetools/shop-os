import { getLocale, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { PurchaseOrderForm } from "@/components/purchasing/purchase-order-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { canEdit } from "@/lib/purchasing/purchase-status";
import { SupabasePurchaseRepository } from "@/lib/purchasing/supabase-purchase-repository";
import { createClient } from "@/lib/supabase/server";

// Edit a purchase order (T-PUR-1): while it is a draft or sent, until the
// first delivery. Otherwise back to the order (the database refuses it too).
export default async function EditPurchaseOrderPage({
  params,
}: PageProps<"/app/purchases/[id]/edit">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const order = await new SupabasePurchaseRepository(await createClient()).get(
    membership.shop.id,
    id.data,
  );
  if (!order) notFound();
  if (!canEdit(order)) redirect(`/app/purchases/${order.id}`);

  const t = await getTranslations("Purchases.form");
  return (
    <Page size="form">
      <PageHeader title={t("editTitle", { number: order.number })} />
      <PurchaseOrderForm
        order={order}
        shopId={membership.shop.id}
        currency={membership.shop.currency}
        locale={(await getLocale()) === "en" ? "en" : "ar"}
      />
    </Page>
  );
}
