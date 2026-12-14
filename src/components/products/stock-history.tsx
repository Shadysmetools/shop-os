import { getTranslations } from "next-intl/server";

import { Who } from "@/components/app/who";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatQty } from "@/lib/format-stock";
import type { StockMovement } from "@/lib/stock/stock-repository";

// A product's stock history (T-INV-3, PRD 02 "Product detail"): each
// change with when, how much, why, the note and who. Newest first.
// T-UX-3: on a phone each change is a stacked card (nothing clipped, no
// sideways scrolling); from md (768px) up, a table: the same width where
// the phone tab bar gives way to the top menu.
export async function StockHistory({
  movements,
  limit,
  locale,
  canManage,
}: {
  movements: StockMovement[];
  limit: number; // how many the page asked for
  locale: "ar" | "en";
  canManage: boolean; // only they can add the opening stock
}) {
  const t = await getTranslations("Stock");

  if (movements.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {canManage ? t("historyEmpty") : t("historyEmptyViewer")}
      </p>
    );

  const why = (m: StockMovement) =>
    m.reason
      ? t(`reasons.${m.reason}`)
      : // Stock a sale put back: its invoice was cancelled (T-SAL-1).
        t(
          m.type === "sale" && m.qty > 0
            ? "types.saleCancelled"
            : `types.${m.type}`,
        );
  const who = (m: StockMovement) => (
    <Who by={m} deleted={t("deletedUser")} someone={t("someone")} />
  );
  // dir="ltr": "-3" keeps its minus on the left in Arabic too.
  const qty = (m: StockMovement) => (
    <span dir="ltr">{formatQty(m.qty, locale, true)}</span>
  );

  return (
    <div className="flex flex-col gap-2">
      {/* Phone: one card per change. display:none on wider screens, so a
          screen reader only ever meets one of the two. */}
      <ul aria-label={t("history")} className="flex flex-col gap-2 md:hidden">
        {movements.map((m) => (
          <li
            key={m.id}
            className="flex flex-col gap-1 rounded-lg border p-3 text-sm"
          >
            <p className="flex items-baseline justify-between gap-3 font-semibold">
              <span className="min-w-0 break-words">{why(m)}</span>
              <span className="text-base tabular-nums">{qty(m)}</span>
            </p>
            <p className="text-muted-foreground">
              {formatDateTime(m.createdAt, locale)}
            </p>
            {m.note && (
              <p dir="auto" className="break-words [overflow-wrap:anywhere]">
                {m.note}
              </p>
            )}
            <div className="text-muted-foreground">{who(m)}</div>
          </li>
        ))}
      </ul>

      <div className="hidden md:block">
        <Table aria-label={t("history")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.when")}</TableHead>
              <TableHead className="text-end">{t("columns.change")}</TableHead>
              <TableHead>{t("columns.why")}</TableHead>
              <TableHead>{t("columns.by")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {movements.map((m) => (
              <TableRow key={m.id}>
                <TableCell>{formatDateTime(m.createdAt, locale)}</TableCell>
                <TableCell className="text-end font-medium tabular-nums">
                  {qty(m)}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {why(m)}
                  {m.note && (
                    <span
                      dir="auto"
                      className="block text-xs break-words text-muted-foreground [overflow-wrap:anywhere]"
                    >
                      {m.note}
                    </span>
                  )}
                </TableCell>
                <TableCell className="whitespace-normal">{who(m)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {movements.length >= limit && (
        <p className="text-xs text-muted-foreground">
          {t("historyLatest", { count: limit })}
        </p>
      )}
    </div>
  );
}
