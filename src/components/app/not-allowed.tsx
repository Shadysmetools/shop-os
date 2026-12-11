import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { Page, PageHeader } from "@/components/app/page-layout";
import { buttonVariants } from "@/components/ui/button";

// Shown when someone opens a page their role may not use (for example a
// cashier typing /app/settings). Next 16's forbidden() is still experimental,
// so this is a plain view.
export async function NotAllowed() {
  const t = await getTranslations("App.notAllowed");

  return (
    <Page size="narrow" role="alert">
      <PageHeader title={t("title")} description={t("body")} />
      <Link
        href="/app"
        className={buttonVariants({ variant: "outline" }) + " self-start"}
      >
        {t("back")}
      </Link>
    </Page>
  );
}
