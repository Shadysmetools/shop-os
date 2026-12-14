import { getTranslations } from "next-intl/server";

import { Who } from "@/components/app/who";
import type { LedgerEntry } from "@/lib/contacts/ledger/contact-ledger-repository";
import { formatMoney } from "@/lib/format-money";
import { formatDateTime } from "@/lib/format-stock";

// A contact's statement (T-CON-4, PRD 03): every line that makes up the
// balance, newest first: what, when, who and how much. One list for phone
// and computer.
export async function ContactStatement({
  entries,
  limit,
  currency,
  locale,
}: {
  entries: LedgerEntry[];
  limit: number; // how many the page asked for
  currency: string;
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Contacts.statement");
  const tStock = await getTranslations("Stock"); // the words for "who"

  if (entries.length === 0)
    return <p className="text-sm text-muted-foreground">{t("empty")}</p>;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{t("signs")}</p>
      <ul
        aria-label={t("title")}
        className="divide-y rounded-xl border bg-card shadow-sm"
      >
        {entries.map((entry) => (
          <li
            key={entry.id}
            className="flex items-start justify-between gap-3 px-4 py-3 text-sm"
          >
            <div className="min-w-0 text-muted-foreground">
              <p className="font-semibold text-foreground">
                {t(`types.${entry.type}`)}
              </p>
              <p>{formatDateTime(entry.createdAt, locale)}</p>
              <Who
                by={entry}
                deleted={tStock("deletedUser")}
                someone={tStock("someone")}
              />
            </div>
            <bdi className="shrink-0 text-base font-semibold tabular-nums">
              {formatMoney(entry.amount, currency, locale, true)}
            </bdi>
          </li>
        ))}
      </ul>
      {entries.length >= limit && (
        <p className="text-xs text-muted-foreground">
          {t("latest", { count: limit })}
        </p>
      )}
    </div>
  );
}
