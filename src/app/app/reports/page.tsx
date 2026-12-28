import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { Card, PageHeader } from "@/components/app/page-layout";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney, formatPercent } from "@/lib/format-money";
import { loadSalesReport } from "@/lib/reports/load-sales-report";
import { reportGroupsOnScreen, rowLabel } from "@/lib/reports/sales-report";
import type { SummaryRow } from "@/lib/reports/reports-repository";

const selectClass =
  "h-11 rounded-lg border border-input bg-transparent px-2.5 text-sm";

// T-REP-4 (PRD 06 REP-4): the sales report, with its two exports for the
// accountant. A plain GET form: ?from=&to=&group= in the URL, and the export
// links carry the same, so the file has the numbers on the screen.
export default async function ReportsPage({
  searchParams,
}: PageProps<"/app/reports">) {
  const loaded = await loadSalesReport(await searchParams);
  if (!loaded) return <NotAllowed />;
  const { report, membership, mine, locale } = loaded;
  const t = await getTranslations("Reports");
  const money = (amount: number) =>
    formatMoney(amount, membership.shop.currency, locale);
  const withCost = report.total.cost !== null;
  const query = new URLSearchParams({
    from: report.from,
    to: report.to,
    group: report.groupBy,
  }).toString();
  const cells = (row: SummaryRow) => (
    <>
      <TableCell className="text-end tabular-nums">
        {money(row.sales)}
      </TableCell>
      {withCost && (
        <>
          <TableCell className="hidden text-end tabular-nums md:table-cell">
            {money(row.cost ?? 0)}
          </TableCell>
          <TableCell className="text-end tabular-nums">
            {money(row.profit ?? 0)}
          </TableCell>
          <TableCell className="hidden text-end tabular-nums md:table-cell">
            {row.marginPct === null ? "-" : formatPercent(row.marginPct)}
          </TableCell>
        </>
      )}
      <TableCell className="text-end tabular-nums">{row.invoices}</TableCell>
    </>
  );

  return (
    <Page>
      <PageHeader
        title={t("title")}
        description={mine ? t("mine") : undefined}
        actions={
          <div className="flex flex-wrap gap-2">
            <a
              href={`/app/reports/csv?${query}`}
              download
              className={buttonVariants({ variant: "outline" })}
            >
              {t("exportCsv")}
            </a>
            <a
              href={`/app/reports/pdf?${query}`}
              download
              className={buttonVariants({ variant: "outline" })}
            >
              {t("exportPdf")}
            </a>
          </div>
        }
      />
      <Card>
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="from">{t("from")}</Label>
            <Input
              id="from"
              name="from"
              type="date"
              defaultValue={report.from}
              className="h-11"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="to">{t("to")}</Label>
            <Input
              id="to"
              name="to"
              type="date"
              defaultValue={report.to}
              className="h-11"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="group">{t("groupBy")}</Label>
            <select
              id="group"
              name="group"
              defaultValue={report.groupBy}
              className={selectClass}
            >
              {reportGroupsOnScreen.map((group) => (
                <option key={group} value={group}>
                  {t(`groups.${group}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline" className="h-11">
            {t("show")}
          </Button>
        </form>
      </Card>

      {report.rows.length === 0 ? (
        <Card className="flex flex-col items-start gap-3">
          <p className="text-muted-foreground">{t("noSales")}</p>
          <Link href="/app/quick-sale" className={buttonVariants()}>
            {t("makeSale")}
          </Link>
        </Card>
      ) : (
        <Table aria-label={t("title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t(`groups.${report.groupBy}`)}</TableHead>
              <TableHead className="text-end">{t("columns.sales")}</TableHead>
              {withCost && (
                <>
                  <TableHead className="hidden text-end md:table-cell">
                    {t("columns.cost")}
                  </TableHead>
                  <TableHead className="text-end">
                    {t("columns.profit")}
                  </TableHead>
                  <TableHead className="hidden text-end md:table-cell">
                    {t("columns.margin")}
                  </TableHead>
                </>
              )}
              <TableHead className="text-end">
                {t("columns.invoices")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map((row, i) => (
              // Deleted sellers have no key: each keeps its own row.
              <TableRow key={row.key ?? `none-${i}`}>
                <TableCell>
                  <bdi>{rowLabel(row, report.groupBy, locale, t)}</bdi>
                </TableCell>
                {cells(row)}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-medium">{t("total")}</TableCell>
              {cells(report.total)}
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </Page>
  );
}
