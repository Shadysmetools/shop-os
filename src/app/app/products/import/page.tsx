import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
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
    <div className="flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("intro")}</p>
      </div>
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">{t("templateTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("templateBody")}</p>
        <p className="text-sm text-muted-foreground">{t("templateTip")}</p>
        <div className="flex flex-wrap gap-4 text-sm">
          <a
            href="/templates/products-template-ar.csv"
            download
            className="underline underline-offset-4"
          >
            {t("templateAr")}
          </a>
          <a
            href="/templates/products-template-en.csv"
            download
            className="underline underline-offset-4"
          >
            {t("templateEn")}
          </a>
        </div>
      </section>
      <ImportForm shopId={membership.shop.id} />
    </div>
  );
}
