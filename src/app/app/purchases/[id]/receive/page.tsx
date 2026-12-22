import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Card, PageHeader } from "@/components/app/page-layout";
import { ReceiveForm } from "@/components/purchasing/receive-form";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { canReceive } from "@/lib/purchasing/purchase-status";
import { SupabasePurchaseRepository } from "@/lib/purchasing/supabase-purchase-repository";
import { createClient } from "@/lib/supabase/server";

// T-PUR-2: "Receive goods" on a purchase order. Owners and managers. Another
// shop's order is "not found".
export default async function ReceiveGoodsPage({
  params,
}: PageProps<"/app/purchases/[id]/receive">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { shop } = membership;
  const order = await new SupabasePurchaseRepository(await createClient()).get(
    shop.id,
    id.data,
  );
  if (!order) notFound();

  const t = await getTranslations("Purchases");
  const back = `/app/purchases/${order.id}`;
  return (
    <Page size="form">
      <PageHeader
        title={t("receive.title", { number: order.number })}
        description={canReceive(order) ? t("receive.intro") : undefined}
      />
      {canReceive(order) ? (
        <ReceiveForm
          order={order}
          shopId={shop.id}
          currency={shop.currency}
          locale={(await getLocale()) === "en" ? "en" : "ar"}
        />
      ) : (
        <Card className="flex flex-col items-start gap-3">
          <p>{t("errors.notReceivable")}</p>
          <Link href={back} className={buttonVariants({ variant: "outline" })}>
            {t("detail.back")}
          </Link>
        </Card>
      )}
    </Page>
  );
}
