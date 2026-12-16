import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { ReturnForm } from "@/components/sales/return-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { productName } from "@/lib/sales/product-name";
import { canReturn } from "@/lib/sales/returns";
import { SupabaseSalesRepository } from "@/lib/sales/supabase-sales-repository";
import { createClient } from "@/lib/supabase/server";
import { saleIdParam } from "@/lib/validation/sales";

// Items of an invoice come back (T-SAL-6). Nothing left to return, or not a
// posted invoice: back to the document (the database refuses it too).
export default async function ReturnPage({
  params,
}: PageProps<"/app/sales/[id]/return">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create"))
    return <NotAllowed />;

  const id = saleIdParam.safeParse((await params).id);
  if (!id.success) notFound();
  const { shop } = membership;
  const sale = await new SupabaseSalesRepository(await createClient()).get(
    shop.id,
    id.data,
  );
  if (!sale) notFound();
  if (!canReturn(sale)) redirect(`/app/sales/${sale.id}`);

  const t = await getTranslations("Sales.returns");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  return (
    <Page size="form">
      <PageHeader
        back={
          <Link
            href={`/app/sales/${sale.id}`}
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("back")}
          </Link>
        }
        title={t.rich("formTitle", {
          number: () => <bdi dir="ltr">{sale.number}</bdi>,
        })}
      />
      <ReturnForm
        sale={sale}
        names={Object.fromEntries(
          sale.lines.map((line) => [line.productId, productName(line, locale)]),
        )}
        shopId={shop.id}
        currency={shop.currency}
        locale={locale}
      />
    </Page>
  );
}
