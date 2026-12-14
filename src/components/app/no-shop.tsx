import { getTranslations } from "next-intl/server";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";

// Shown on every /app page to someone who belongs to no shop (T-ACC-14):
// an owner removed them, or they were invited and haven't accepted yet. The
// text fits both. Their requests already get no shop data (RLS); this just
// says so kindly instead of empty pages.
export async function NoShop() {
  const t = await getTranslations("App.noShopPage");

  return (
    <Page size="narrow">
      <PageHeader title={t("title")} description={t("body")} />
    </Page>
  );
}
