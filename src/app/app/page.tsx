import { getTranslations } from "next-intl/server";

import { getMyShop, requireUser } from "@/lib/auth";

// Placeholder dashboard. The owner dashboard itself is SO-M6.
export default async function AppHome() {
  await requireUser();
  const shop = await getMyShop();
  const t = await getTranslations("App");

  return (
    <div className="flex flex-col gap-2">
      {shop && (
        <h1 className="text-2xl font-bold">
          {t("welcome", { shop: shop.name })}
        </h1>
      )}
      <p className="text-muted-foreground">{t("emptyDashboard")}</p>
    </div>
  );
}
