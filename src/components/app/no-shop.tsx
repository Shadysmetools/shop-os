import { getTranslations } from "next-intl/server";

// Shown on every /app page to someone who belongs to no shop (T-ACC-14):
// an owner removed them, or they were invited and haven't accepted yet. The
// text fits both. Their requests already get no shop data (RLS); this just
// says so kindly instead of empty pages.
export async function NoShop() {
  const t = await getTranslations("App.noShopPage");

  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("body")}</p>
    </div>
  );
}
