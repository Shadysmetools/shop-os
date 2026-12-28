import type { NextRequest } from "next/server";

import { exportName, loadSalesReport } from "@/lib/reports/load-sales-report";
import { salesReportCsv } from "@/lib/reports/sales-report";

// T-REP-4: "Export CSV" on the sales report: the same numbers as the page.
export async function GET(request: NextRequest) {
  const loaded = await loadSalesReport(
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!loaded) return new Response("Not found", { status: 404 });
  const { report, membership, locale, t } = loaded;
  const csv = salesReportCsv(report, {
    locale,
    currency: membership.shop.currency,
    t,
  });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportName(report, "csv")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
