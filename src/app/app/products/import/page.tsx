import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader, Section } from "@/components/app/page-layout";

import { ImportForm } from "@/components/products/import-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";

// Import products from a CSV (T-INV-5). Owners and managers only, like
// adding a product. Upload → preview with errors → import the good rows.
export default async function ImportProductsPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;
  const t = await getTranslations("Products.import");

  return (
    <Page size="wide">
      <PageHeader title={t("title")} description={t("intro")} />
      <Section title={t("templateTitle")} className="space-y-2">
        <p className="text-sm text-muted-foreground">{t("templateBody")}</p>
        <p className="text-sm text-muted-foreground">{t("templateTip")}</p>
        <div className="flex flex-wrap gap-x-6 text-sm">
          <a
            href="/templates/products-template-ar.csv"
            download
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("templateAr")}
          </a>
          <a
            href="/templates/products-template-en.csv"
            download
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("templateEn")}
          </a>
        </div>
      </Section>
      <ImportForm shopId={membership.shop.id} />
    </Page>
  );
}
