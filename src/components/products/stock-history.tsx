import { getTranslations } from "next-intl/server";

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

  return (
    <div className="flex flex-col gap-2">
      <Table aria-label={t("history")}>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.when")}</TableHead>
            <TableHead className="text-end">{t("columns.change")}</TableHead>
            <TableHead>{t("columns.why")}</TableHead>
            <TableHead className="hidden sm:table-cell">
              {t("columns.by")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {movements.map((m) => (
            <TableRow key={m.id}>
              <TableCell>{formatDateTime(m.createdAt, locale)}</TableCell>
              {/* dir="ltr": "-3" keeps its minus on the left in Arabic too. */}
              <TableCell className="text-end font-medium tabular-nums">
                <span dir="ltr">{formatQty(m.qty, locale, true)}</span>
              </TableCell>
              <TableCell className="whitespace-normal">
                {m.reason ? t(`reasons.${m.reason}`) : t(`types.${m.type}`)}
                {m.note && (
                  <span
                    dir="auto"
                    className="block text-xs text-muted-foreground"
                  >
                    {m.note}
                  </span>
                )}
                {/* On a phone the "By" column is hidden: show it here. */}
                <span className="block text-xs text-muted-foreground sm:hidden">
                  <Who movement={m} deleted={t("deletedUser")} />
                </span>
              </TableCell>
              <TableCell className="hidden whitespace-normal sm:table-cell">
                <Who movement={m} deleted={t("deletedUser")} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {movements.length >= limit && (
        <p className="text-xs text-muted-foreground">
          {t("historyLatest", { count: limit })}
        </p>
      )}
    </div>
  );
}

// The name is the user's own and can be changed by them, so the email
// (which can't be faked) is always shown too, as its own element on its
// own line: a name typed to look like "Mona · owner@shop.com" can't pass
// for the real email.
function Who({
  movement,
  deleted,
}: {
  movement: StockMovement;
  deleted: string;
}) {
  if (!movement.userEmail) return <>{deleted}</>;
  return (
    <span className="flex flex-col">
      {movement.userName && <bdi>{movement.userName}</bdi>}
      <bdi className="text-xs text-muted-foreground">{movement.userEmail}</bdi>
    </span>
  );
}
