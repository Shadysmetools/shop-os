import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { NoOpenShop } from "@/components/app/no-open-shop";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { buttonVariants } from "@/components/ui/button";
import { getMyMembership, getMyMemberships } from "@/lib/auth";

// Shown when someone opens a page their role may not use (for example a
// cashier typing /app/settings). Next 16's forbidden() is still experimental,
// so this is a plain view. With no open shop the role isn't the problem (I
// was removed while using the app): say what's next instead.
export async function NotAllowed() {
  if (!(await getMyMembership()))
    return <NoOpenShop memberships={await getMyMemberships()} />;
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
