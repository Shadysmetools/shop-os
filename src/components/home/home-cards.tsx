import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import { formatQty } from "@/lib/format-stock";
import type { HomeCards } from "@/lib/home/home-cards";
import { cn } from "@/lib/utils";

// The home screen cards (T-UX-2). Big numbers, one per card, made for a phone.
export async function HomeCardsView({
  cards,
  canAdd,
  currency,
  locale,
}: {
  cards: HomeCards;
  canAdd: boolean;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Dashboard");

  if (cards.kind === "empty") {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="font-medium">{t("emptyTitle")}</p>
        {canAdd ? (
          <Link
            href="/app/products/new"
            className={cn(buttonVariants({ size: "lg" }), "w-full sm:w-auto")}
          >
            {t("addFirst")}
          </Link>
        ) : (
          <p className="text-muted-foreground">{t("emptyViewer")}</p>
        )}
      </div>
    );
  }

  const low = cards.lowStock;
  const lowCard = (
    <Card
      label={t("lowStock")}
      value={formatQty(low.count, locale, false)}
      hint={low.count === 0 ? t("lowStockNone") : undefined}
      tone={low.count > 0 ? "red" : "plain"}
    />
  );

  return (
    <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {low.href ? (
        <Link href={low.href} className="block h-full">
          {lowCard}
        </Link>
      ) : (
        lowCard
      )}
      <Card
        label={t("products")}
        value={formatQty(cards.productCount, locale, false)}
      />
      {cards.stockValue !== null && (
        <Card
          label={t("stockValue")}
          value={formatMoney(cards.stockValue, currency, locale)}
          hint={t("stockValueHint")}
        />
      )}
    </div>
  );
}

function Card({
  label,
  value,
  hint,
  tone = "plain",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "plain" | "red";
}) {
  return (
    <div
      className={cn(
        "flex h-full flex-col gap-1 rounded-lg border p-4",
        tone === "red" &&
          "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100",
      )}
    >
      <span className="text-sm">{label}</span>
      <span className="text-3xl font-bold">{value}</span>
      {hint && <span className="text-xs opacity-80">{hint}</span>}
    </div>
  );
}
