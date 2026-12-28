import type { NextRequest } from "next/server";

import { shopForPdf } from "@/lib/invoice-pdf/shop-for-pdf";
import { exportName, loadSalesReport } from "@/lib/reports/load-sales-report";
import { renderSalesReportPdf } from "@/lib/reports/sales-report-pdf";

// T-REP-4: "Export PDF" on the sales report: the shop, the dates, the table.
export async function GET(request: NextRequest) {
  const loaded = await loadSalesReport(
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!loaded) return new Response("Not found", { status: 404 });
  const { report, supabase, membership, locale, t } = loaded;
  const { shop, logo } = await shopForPdf(supabase, membership.shop.id);
  const pdf = await renderSalesReportPdf({ report, shop, logo, locale, t });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${exportName(report, "pdf")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
