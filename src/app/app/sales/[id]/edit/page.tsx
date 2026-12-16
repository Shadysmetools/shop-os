import { getLocale, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { QuotationForm } from "@/components/sales/quotation-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { saleIdParam } from "@/lib/validation/sales";

// Edit a draft quotation (T-SAL-1). Anything else can't be edited: go back to
// the document (the database refuses it too).
export default async function EditQuotationPage({
  params,
}: PageProps<"/app/sales/[id]/edit">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const id = saleIdParam.safeParse((await params).id);
  if (!id.success) notFound();
  const quotation = await new SupabaseSalesRepository(await createClient()).get(
    membership.shop.id,
    id.data,
  );
  if (!quotation) notFound();
  if (quotation.status !== "draft") redirect(`/app/sales/${quotation.id}`);

  const t = await getTranslations("Sales.form");
  return (
    <Page size="form">
      <PageHeader title={t("editTitle", { number: quotation.number })} />
      <QuotationForm
        quotation={quotation}
        shopId={membership.shop.id}
        role={membership.role}
        currency={membership.shop.currency}
        locale={(await getLocale()) === "en" ? "en" : "ar"}
      />
    </Page>
  );
}
