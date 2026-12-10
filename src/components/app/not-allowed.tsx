import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

// Shown when someone opens a page their role may not use (for example a
// cashier typing /app/settings). Next 16's forbidden() is still experimental,
// so this is a plain view.
export async function NotAllowed() {
  const t = await getTranslations("App.notAllowed");

  return (
    <div role="alert" className="flex flex-col gap-2">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("body")}</p>
      <Link
        href="/app"
        className={buttonVariants({ variant: "outline" }) + " self-start"}
      >
        {t("back")}
      </Link>
    </div>
  );
}
