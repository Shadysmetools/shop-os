import { getTranslations } from "next-intl/server";
import {
  ChevronDown,
  HandCoins,
  ShoppingBag,
  TrendingUp,
  Trophy,
} from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { formatMoney, formatPercent } from "@/lib/format-money";
import { formatQty } from "@/lib/format-stock";
import { averageTicket, percentChange } from "@/lib/pricing";
import type { Dashboard } from "@/lib/reports/dashboard";
import type { SummaryRow } from "@/lib/reports/reports-repository";
import { cn } from "@/lib/utils";

import { WeekChart } from "./week-chart";

// T-REP-2: the owner dashboard (PRD 06 REP-1, REP-3). Today's numbers, each
// card opens the list behind its number, and a 7-day chart. Server only.
// The low-stock card is the home card below it (HomeCardsView).
export async function DashboardView({
  data,
  mine = false,
  currency,
  locale,
}: {
  data: Dashboard;
  /** T-REP-3: a cashier's own sales (D4): "My sales today". */
  mine?: boolean;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Dashboard");
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const { today, yesterday, receivables } = data;
  const soldToday = today.invoices > 0 || today.sales !== 0;
  const average = averageTicket(today.sales, today.invoices);
  const yesterdayAverage = averageTicket(yesterday.sales, yesterday.invoices);
  // Yesterday, and the change in % when there is one: "Yesterday 500 (+20%)".
  const versus = (now: number, before: number) => {
    const pct = percentChange(now, before);
    return (
      t("yesterday", { money: money(before) }) +
      (pct === null ? "" : ` (${ltr(`${pct > 0 ? "+" : ""}${pct}%`)})`)
    );
  };
  const byProfit = [...data.byProduct].sort(
    (a, b) => (b.profit ?? 0) - (a.profit ?? 0),
  );
  const name = (row: { label: string | null; labelAr: string | null }) =>
    (locale === "ar" ? row.labelAr : row.label) ?? t("noName");

  return (
    <section aria-labelledby="today" className="flex flex-col gap-4">
      <h2 id="today" className="text-lg font-semibold">
        {t("today")}
      </h2>
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <OpenCard
          icon={<ShoppingBag aria-hidden="true" className="size-6" />}
          label={t(mine ? "mySalesToday" : "salesToday")}
          value={soldToday ? money(today.sales) : null}
          empty={
            <>
              <span>{t("noSalesToday")}</span>
              {/* In the morning: how yesterday went. */}
              {yesterday.invoices > 0 && (
                <span className="text-sm">
                  {t("yesterday", { money: money(yesterday.sales) })} ·{" "}
                  {t("invoices", { count: yesterday.invoices })}
                </span>
              )}
              <Link
                href="/app/quick-sale"
                className={cn(buttonVariants({ size: "lg" }), "w-full")}
              >
                {t("makeSale")}
              </Link>
            </>
          }
          lines={[
            t("invoices", { count: today.invoices }) +
              (average === null
                ? ""
                : ` · ${t("average", { money: money(average) })}`),
            versus(today.sales, yesterday.sales),
            // Nothing yesterday: the line above already says 0.00.
            yesterdayAverage === null
              ? ""
              : t("yesterdayInvoices", { count: yesterday.invoices }) +
                ` · ${t("average", { money: money(yesterdayAverage) })}`,
          ].filter(Boolean)}
        >
          <ProductList
            rows={data.byProduct}
            name={name}
            value={(row) => money(row.sales)}
            heading={t("salesColumn")}
          />
        </OpenCard>

        {today.profit !== null && (
          <OpenCard
            icon={<TrendingUp aria-hidden="true" className="size-6" />}
            label={t("profitToday")}
            value={soldToday ? money(today.profit) : null}
            empty={<span>{t("noProfitToday")}</span>}
            lines={[
              today.marginPct === null
                ? ""
                : t("margin", { pct: ltr(formatPercent(today.marginPct)) }),
              yesterday.profit === null
                ? ""
                : versus(today.profit ?? 0, yesterday.profit),
            ].filter(Boolean)}
          >
            <ProductList
              rows={byProfit}
              name={name}
              value={(row) =>
                money(row.profit ?? 0) +
                (row.marginPct === null
                  ? ""
                  : ` · ${ltr(formatPercent(row.marginPct))}`)
              }
              heading={t("profitColumn")}
            />
          </OpenCard>
        )}

        <div className="flex flex-col gap-3 rounded-xl border bg-card p-5 shadow-sm">
          <span className="flex items-center gap-2 text-base font-medium">
            <Trophy aria-hidden="true" className="size-6" />
            {t(mine ? "myTopToday" : "topToday")}
          </span>
          {data.top.length === 0 ? (
            <span className="text-muted-foreground">{t("noTopToday")}</span>
          ) : (
            <ol className="flex flex-col gap-1">
              {data.top.map((p) => (
                <li key={p.productId} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">
                    {(locale === "ar" ? p.nameAr : p.nameEn) ??
                      p.nameAr ??
                      p.nameEn}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {formatQty(p.qty, locale, false)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        {receivables && (
          <OpenCard
            icon={<HandCoins aria-hidden="true" className="size-6" />}
            label={t("owed")}
            value={receivables.debtors > 0 ? money(receivables.total) : null}
            empty={<span>{t("nobodyOwes")}</span>}
            lines={[t("debtors", { count: receivables.debtors })]}
          >
            <ul className="flex flex-col gap-2">
              {receivables.rows.map((d) => (
                <li key={d.contactId} className="flex justify-between gap-3">
                  <Link
                    href={`/app/contacts/${d.contactId}`}
                    className="min-w-0 truncate underline-offset-4 hover:underline"
                  >
                    {d.name}
                  </Link>
                  <span className="shrink-0 text-end tabular-nums">
                    {money(d.balance)}
                    <span className="block text-sm text-muted-foreground">
                      {t("days", { count: d.oldestUnpaidDays })}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <Link
              href="/app/contacts?type=owing"
              className="text-sm font-medium underline underline-offset-4"
            >
              {t("everyoneOwing")}
            </Link>
          </OpenCard>
        )}
      </div>

      <WeekChart
        week={data.week}
        mine={mine}
        currency={currency}
        locale={locale}
      />
    </section>
  );
}

// "+20%" stays "+20%" inside Arabic text (not "%20+"): a left-to-right
// island (Unicode isolate marks).
const ltr = (text: string) => `\u2066${text}\u2069`;

// A card that opens (a native <details>: works without JavaScript and with
// a keyboard). With nothing to show it is a plain card with its empty text.
function OpenCard({
  icon,
  label,
  value,
  empty,
  lines,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  empty: React.ReactNode;
  lines: string[];
  children: React.ReactNode;
}) {
  const head = (
    <span className="flex items-center gap-2 text-base font-medium">
      {icon}
      {label}
    </span>
  );
  if (value === null)
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-5 text-muted-foreground shadow-sm">
        {head}
        {empty}
      </div>
    );
  return (
    <details className="group rounded-xl border bg-card shadow-sm open:border-primary">
      <summary className="flex cursor-pointer list-none flex-col gap-2 rounded-xl p-5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-center justify-between gap-2">
          {head}
          <ChevronDown
            aria-hidden="true"
            className="size-5 transition-transform group-open:rotate-180"
          />
        </span>
        <span className="text-4xl leading-tight font-bold tabular-nums">
          {value}
        </span>
        {lines.map((line) => (
          <span key={line} className="text-sm text-muted-foreground">
            {line}
          </span>
        ))}
      </summary>
      <div className="flex flex-col gap-3 border-t px-5 py-4">{children}</div>
    </details>
  );
}

// Today's products, biggest first: the list behind sales and profit.
function ProductList({
  rows,
  name,
  value,
  heading,
}: {
  rows: SummaryRow[];
  name: (row: SummaryRow) => string;
  value: (row: SummaryRow) => string;
  heading: string;
}) {
  return (
    <ul aria-label={heading} className="flex flex-col gap-1">
      {rows.map((row) => (
        <li key={row.key ?? "none"} className="flex justify-between gap-3">
          <span className="min-w-0 truncate">{name(row)}</span>
          <span className="shrink-0 tabular-nums">{value(row)}</span>
        </li>
      ))}
    </ul>
  );
}
