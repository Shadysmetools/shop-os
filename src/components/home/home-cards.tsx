import { getTranslations } from "next-intl/server";
import { Package, TriangleAlert, Wallet } from "lucide-react";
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

  return (
    <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Card
        href={low.href}
        icon={<TriangleAlert aria-hidden="true" className="size-6" />}
        label={t("lowStock")}
        value={formatQty(low.count, locale, false)}
        hint={low.count === 0 ? t("lowStockNone") : undefined}
        tone={low.count > 0 ? "red" : "plain"}
      />
      <Card
        href="/app/products"
        icon={<Package aria-hidden="true" className="size-6" />}
        label={t("products")}
        value={formatQty(cards.productCount, locale, false)}
      />
      {cards.stockValue !== null && (
        <Card
          href="/app/products"
          icon={<Wallet aria-hidden="true" className="size-6" />}
          label={t("stockValue")}
          value={formatMoney(cards.stockValue, currency, locale)}
          hint={t("stockValueHint")}
        />
      )}
    </div>
  );
}

// One card. With an href the whole card is a link (a big tap target); the
// low-stock card has none for roles that may not open that page.
function Card({
  href,
  icon,
  label,
  value,
  hint,
  tone = "plain",
}: {
  href: string | null;
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: "plain" | "red";
}) {
  const className = cn(
    "flex h-full flex-col gap-2 rounded-xl border bg-card p-5 shadow-sm",
    tone === "red" &&
      "border-red-300 bg-danger-soft text-danger-soft-foreground dark:border-red-900",
    href &&
      "transition-colors hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
  );
  const body = (
    <>
      <span className="flex items-center gap-2 text-base font-medium">
        {icon}
        {label}
      </span>
      <span className="text-5xl leading-tight font-bold tabular-nums">
        {value}
      </span>
      {hint && <span className="text-sm opacity-80">{hint}</span>}
    </>
  );
  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
