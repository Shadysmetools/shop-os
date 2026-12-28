import { execFileSync } from "node:child_process";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

import { SupabaseShopSummaryRepository } from "@/lib/home/supabase-shop-summary-repository";
import { SupabaseStockAlertRepository } from "@/lib/stock/supabase-stock-alert-repository";
import { logInWithPassword } from "@/test/local-supabase";

import { loadDashboard } from "./dashboard";
import { addDays, shopToday } from "./report-dates";
import { SupabaseReportsRepository } from "./supabase-reports-repository";

// T-REP-5: speed budgets with 50,000 invoices. `pnpm perf:seed` makes the
// big fake shop (supabase/perf/big-shop.sql), `pnpm perf:check` runs this.
// Not in CI (it needs the seed); run it before a change to a report or a
// sales/stock table. Times are through the real API, like the app's.

const perfShop = "5e000000-0000-4000-8000-00000000000e";
const smallShop = "5a000000-0000-4000-8000-00000000000a"; // seed.sql: Ahmed Mobile
const ahmed = "a0000000-0000-4000-8000-000000000001";

/** The home page's data: the low-stock badge (app/layout.tsx, every page),
 *  the cards and the dashboard (app/page.tsx). */
const HOME_BUDGET_MS = 300;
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
        new SupabaseStockAlertRepository(client).countOpen(perfShop),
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
    const from = addDays(today, -365);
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
  `select * from public.open_stock_alerts('${smallShop}')`,
];

/** The call's row count ("rows 3") and each big table it scanned whole. */
function fullScans(sql: string): string[] {
  const script = `
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"${ahmed}","role":"authenticated"}', true) \\g /dev/null
select 'rows ' || count(*) from (${sql}) as answer;
reset role;
select x.relname || ' ' || x.seq_scan || 'x (' || c.reltuples::bigint || ' rows)'
from pg_stat_xact_user_tables x join pg_class c on c.oid = x.relid
where x.schemaname = 'public' and x.seq_scan > 0 and c.reltuples > 1000;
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
  // Or the check would pass on an empty database.
  it("the tables are big and the small shop has data", () => {
    const sizes = execFileSync(
      "docker",
      ["exec", "-i", "supabase_db_shop-os", "psql", "-U", "postgres", "-qAt"],
      {
        input: `select min(reltuples) from pg_class where oid in (
  'public.sales_lines'::regclass, 'public.stock_movements'::regclass,
  'public.products'::regclass, 'public.contact_ledger'::regclass);`,
        encoding: "utf8",
      },
    );
    expect(Number(sizes.trim())).toBeGreaterThan(1000);
  });

  it.each(calls)("%s", (sql) => {
    const [count, ...scans] = fullScans(sql);
    expect(count, "the small shop's answer").toMatch(/^rows [1-9]/);
    expect(scans).toEqual([]);
  });
});
