import { getTranslations } from "next-intl/server";

import { formatMoney } from "@/lib/format-money";
import { sumMoney } from "@/lib/pricing";

// T-REP-2: sales of the last 7 days as bars. Plain HTML, no chart library:
// the bars sit in a row that follows the page's direction, so in Arabic the
// oldest day is on the right and time reads right to left, like the text.
export async function WeekChart({
  week,
  mine = false,
  currency,
  locale,
}: {
  week: { day: string; sales: number }[];
  mine?: boolean;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Dashboard");
  const most = Math.max(...week.map((d) => d.sales), 0);
  const weekday = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-US",
    { weekday: "short", timeZone: "UTC" },
  );

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="week" className="text-base font-medium">
          {t(mine ? "myWeek" : "week")}
        </h3>
        {most > 0 && (
          <span className="text-sm text-muted-foreground">
            {t("weekTotal", {
              money: formatMoney(
                sumMoney(week.map((d) => d.sales)),
                currency,
                locale,
              ),
            })}
          </span>
        )}
      </div>
      {most === 0 ? (
        <p className="text-muted-foreground">{t("noSalesWeek")}</p>
      ) : (
        <ol
          aria-labelledby="week"
          className="flex h-40 items-end gap-1 sm:gap-2"
        >
          {week.map(({ day, sales }) => {
            const label = weekday.format(new Date(`${day}T00:00:00Z`));
            const amount = formatMoney(sales, currency, locale);
            return (
              <li
                key={day}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              >
                <span className="sr-only">
                  {label}: {amount}
                </span>
                <span
                  aria-hidden="true"
                  className="flex w-full flex-1 items-end"
                >
                  <span
                    title={amount}
                    data-day={day}
                    className="w-full rounded-t bg-primary"
                    // A returns-only day (below 0) shows no bar.
                    style={{
                      height: `${Math.max(0, (sales / most) * 100)}%`,
                    }}
                  />
                </span>
                <span
                  aria-hidden="true"
                  className="max-w-full truncate text-xs text-muted-foreground"
                >
                  {label}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
