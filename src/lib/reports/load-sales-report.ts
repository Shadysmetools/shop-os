import { getLocale, getTranslations } from "next-intl/server";

import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

import { shopToday } from "./report-dates";
import { reportQuery, type SalesReport } from "./sales-report";
import { shopTimezone } from "./shop-timezone";
import { SupabaseReportsRepository } from "./supabase-reports-repository";

type Params = Record<string, string | string[] | undefined>;

/**
 * T-REP-4: the sales report of my open shop for ?from=&to=&group=, for the
 * page and both exports, so they always show the same numbers. Null: I may
 * not see sales. A cashier gets only their own (D4: the report function
 * itself filters, and leaves cost and profit empty).
 */
export async function loadSalesReport(params: Params) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "sales.create")) return null;

  const supabase = await createClient();
  const shopId = membership.shop.id;
  const today = shopToday(await shopTimezone(supabase, shopId));
  const query = reportQuery(params, today);
  const reports = new SupabaseReportsRepository(supabase);
  const [rows, [total]] = await Promise.all([
    reports.salesSummary(shopId, query),
    reports.salesSummary(shopId, { from: query.from, to: query.to }),
  ]);
  const report: SalesReport = { ...query, rows, total };
  return {
    report,
    supabase,
    membership,
    mine: !can(membership.role, "sales.viewAll"),
    locale: ((await getLocale()) === "en" ? "en" : "ar") as "ar" | "en",
    t: await getTranslations("Reports"),
  };
}

/** The file name of an export: sales-by-day-2026-11-01-2026-11-30.csv */
export const exportName = (report: SalesReport, ext: "csv" | "pdf") =>
  `sales-by-${report.groupBy}-${report.from}-${report.to}.${ext}`;
