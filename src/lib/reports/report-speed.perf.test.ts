import { execFileSync } from "node:child_process";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

import { SupabaseShopSummaryRepository } from "@/lib/home/supabase-shop-summary-repository";
import { logInWithPassword } from "@/test/local-supabase";

import { loadDashboard } from "./dashboard";
import { shopToday } from "./report-dates";
import { SupabaseReportsRepository } from "./supabase-reports-repository";

// T-REP-5: speed budgets with 50,000 invoices. `pnpm perf:seed` makes the
// big fake shop (supabase/perf/big-shop.sql), `pnpm perf:check` runs this.
// Not in CI (it needs the seed); run it before a change to a report or a
// sales/stock table. Times are through the real API, like the app's.

const perfShop = "5e000000-0000-4000-8000-00000000000e";
const smallShop = "5a000000-0000-4000-8000-00000000000a"; // seed.sql: Ahmed Mobile
const ahmed = "a0000000-0000-4000-8000-000000000001";

/** The home page's data (src/app/app/page.tsx): the cards + the dashboard. */
const HOME_BUDGET_MS = 500;
/** PRD 06: a year of sales, by product, in under 2 seconds. */
const YEAR_BUDGET_MS = 2000;

let client: SupabaseClient;

beforeAll(async () => {
  const owner = await logInWithPassword(
    "perf-owner@perf.shop-os.test",
    "perf-password-1",
  ).catch(() => {
    throw new Error("No Perf Shop: run `pnpm perf:seed` first.");
  });
  client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${owner.token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
});

/** The middle time of 5 runs, after one to warm up. */
async function median(run: () => Promise<unknown>): Promise<number> {
  await run();
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[2];
}

describe("with 50,000 invoices", () => {
  it(`the owner's home page data takes under ${HOME_BUDGET_MS} ms`, async () => {
    const today = shopToday("Africa/Cairo");
    const ms = await median(() =>
      Promise.all([
        new SupabaseShopSummaryRepository(client).summary(perfShop),
        loadDashboard(new SupabaseReportsRepository(client), perfShop, today, {
          mine: false,
        }),
      ]),
    );
    console.log(`home page data: ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(HOME_BUDGET_MS);
  });

  it(`a year by product takes under ${YEAR_BUDGET_MS} ms`, async () => {
    const today = shopToday("Africa/Cairo");
    const from = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
    const ms = await median(() =>
      new SupabaseReportsRepository(client).salesSummary(perfShop, {
        from,
        to: today,
        groupBy: "product",
      }),
    );
    console.log(`a year by product: ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(YEAR_BUDGET_MS);
  });
});

// Every report and home function, for a small shop while the tables are big
// (like production: many shops, each a small part of every table). Postgres
// counts the full scans of the current transaction (pg_stat_xact_user_tables);
// none may touch a table over 1,000 rows. psql runs inside the local
// database container.
const calls = [
  ...["total", "day", "product", "category", "seller"].map(
    (group) =>
      `select * from public.report_sales_summary('${smallShop}', current_date - 365, current_date, '${group}')`,
  ),
  `select * from public.report_top_products('${smallShop}', current_date - 365, current_date, 'qty', 5)`,
  `select * from public.report_receivables('${smallShop}', 5)`,
  `select * from public.shop_home_summary('${smallShop}')`,
];

function fullScans(sql: string): string[] {
  const script = `
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"${ahmed}","role":"authenticated"}', true) \\g /dev/null
\\o /dev/null
${sql};
\\o
reset role;
select x.relname || ' ' || x.seq_scan || 'x (' || t.n_live_tup || ' rows)'
from pg_stat_xact_user_tables x join pg_stat_user_tables t using (relid)
where x.schemaname = 'public' and x.seq_scan > 0 and t.n_live_tup > 1000;
rollback;
`;
  const out = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_shop-os",
      "psql",
      "-U",
      "postgres",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: script, encoding: "utf8" },
  );
  return out.split("\n").filter(Boolean);
}

describe("no full scan of a big table (over 1,000 rows)", () => {
  it.each(calls)("%s", (sql) => {
    expect(fullScans(sql)).toEqual([]);
  });
});
