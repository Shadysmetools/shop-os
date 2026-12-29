import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { moneyDecimals, plainMoney } from "@/lib/pricing";

// T-AI-3: the assistant's tools (PRD 07 "Tools", ADR 0003 rules 1-3).
// - The shop is never an input. Each call names only the Telegram user the
//   webhook verified; the database (migration 20270109090000) finds their
//   linked shop and runs the REP-1 report function as them.
// - Read only: the database functions are STABLE, and PostgREST runs a
//   STABLE function in a read-only transaction (POST or GET; checked: a
//   write inside one is refused). POST, not GET: in a URL the owner's words
//   could be read as a filter ("in.ear") and would end up in access logs.
// - Small: each result is JSON under 2 KB, a few rows plus totals.

/** Calls one ai_* database function, read only. */
export type ToolDb = {
  call(fn: string, args: Record<string, unknown>): Promise<unknown[]>;
};

export type ToolContext = {
  /** From the verified webhook message, never from the model. */
  telegramUserId: string;
  db: ToolDb;
};

export type ToolResult =
  | { ok: true; result: Record<string, unknown> }
  | {
      ok: false;
      error: "unknown_tool" | "invalid_input" | "not_linked" | "failed";
    };

type Shop = { name: string; currency: string; timezone: string; today: string };

const MAX_BYTES = 2000;
// A short pattern (it goes to Claude with every question), and a real-day
// check here: 2026-02-30 is refused.
const isRealDay = (text: string) => {
  const [y, m, d] = text.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
};
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isRealDay);
const range = {
  from: day.describe("First day, YYYY-MM-DD, in the shop's time zone"),
  to: day.describe("Last day, YYYY-MM-DD, included"),
};
const oneYear = (r: { from: string; to: string }) =>
  // from..to both included: 366 days at most (a leap year).
  r.from <= r.to && (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 <= 365;
const limit = (max: number, fallback: number) =>
  z.number().int().min(1).max(max).default(fallback);

const short = (text: string | null | undefined) =>
  text == null ? null : text.length > 60 ? `${text.slice(0, 59)}…` : text;

type Tool<S extends z.ZodType> = {
  description: string;
  input: S;
  run(
    ctx: ToolContext,
    input: z.output<S>,
    shop: Shop,
  ): Promise<Record<string, unknown>>;
};
const tool = <S extends z.ZodType>(t: Tool<S>) => t;

const tools = {
  sales_summary: tool({
    description:
      "Sales, profit, margin and invoice count for a range of days, as one total or grouped by day, product, category or seller. Use for questions like 'how much did I sell today?'.",
    input: z
      .strictObject({
        ...range,
        group_by: z
          .enum(["total", "day", "product", "category", "seller"])
          .default("total"),
      })
      .refine(oneYear),
    async run(ctx, input, shop) {
      const summary = (group_by: string) =>
        call(ctx, "ai_sales_summary", {
          p_from: input.from,
          p_to: input.to,
          p_group_by: group_by,
        }) as Promise<SummaryRow[]>;
      let rows = await summary(input.group_by);
      // By day the report goes oldest first; the newest days matter most,
      // and only the first 15 rows fit.
      if (input.group_by === "day") rows = [...rows].reverse();
      const money = moneyOf(shop);
      // By day the report has no label: the day is its key (YYYY-MM-DD).
      const shape = (r: SummaryRow) => ({
        ...(input.group_by === "day" && r.key !== "total"
          ? { date: r.key }
          : { name: short(r.label), name_ar: short(r.label_ar) }),
        sales: money(r.sales),
        profit: r.profit == null ? null : money(r.profit),
        margin_pct: r.margin_pct == null ? null : Number(r.margin_pct),
        invoices: Number(r.invoices),
      });
      // Grouped rows may be cut: the period's total comes from the report
      // too (never added up here, rule 4).
      const total =
        input.group_by === "total" ? null : (await summary("total"))[0];
      return {
        from: input.from,
        to: input.to,
        currency: shop.currency,
        ...(total ? { total: shape(total) } : {}),
        rows: rows.slice(0, 15).map(shape),
        ...(rows.length > 15 ? { more: rows.length - 15 } : {}),
      };
    },
  }),

  top_products: tool({
    description:
      "The best-selling products for a range of days, by quantity sold or by profit.",
    input: z
      .strictObject({
        ...range,
        // What report_top_products can sort by.
        sort: z.enum(["qty", "profit"]).default("qty"),
        limit: limit(10, 5),
      })
      .refine(oneYear),
    async run(ctx, input, shop) {
      const rows = (await call(ctx, "ai_top_products", {
        p_from: input.from,
        p_to: input.to,
        p_sort: input.sort,
        p_limit: input.limit,
      })) as TopRow[];
      const money = moneyOf(shop);
      return {
        from: input.from,
        to: input.to,
        currency: shop.currency,
        rows: rows.map((r) => ({
          name: short(r.name_en ?? r.name_ar),
          name_ar: short(r.name_ar ?? r.name_en),
          qty: Number(r.qty),
          sales: money(r.sales),
          profit: r.profit == null ? null : money(r.profit),
        })),
      };
    },
  }),

  receivables: tool({
    description:
      "Who owes the shop money: the total owed, how many customers owe, and the biggest debts first, each with how many days its oldest unpaid invoice is.",
    input: z.strictObject({ limit: limit(10, 5) }),
    async run(ctx, input, shop) {
      // The report lists the oldest debts first: take its most (100) and keep
      // the biggest.
      const all = (await call(ctx, "ai_receivables", {
        p_limit: 100,
      })) as DebtRow[];
      const rows = [...all]
        .sort((a, b) => Number(b.balance) - Number(a.balance))
        .slice(0, input.limit);
      const money = moneyOf(shop);
      return {
        currency: shop.currency,
        total_owed: money(all[0]?.total_balance ?? 0),
        debtors: Number(all[0]?.debtors ?? 0),
        // More than 100 owe: the biggest are picked from the 100 oldest only.
        ...(Number(all[0]?.debtors ?? 0) > 100 ? { top_of_oldest: 100 } : {}),
        top: rows.map((r) => ({
          name: short(r.name),
          owes: money(r.balance),
          oldest_unpaid_days: r.oldest_unpaid_days,
        })),
      };
    },
  }),

  low_stock: tool({
    description:
      "Products at or below their minimum stock right now: how many, and the first ones with on hand and minimum.",
    input: z.strictObject({ limit: limit(20, 10) }),
    async run(ctx, input) {
      const rows = (await call(ctx, "ai_low_stock", {})) as LowRow[];
      return {
        count: rows.length,
        items: rows.slice(0, input.limit).map((r) => ({
          name: short(r.name_en ?? r.name_ar),
          name_ar: short(r.name_ar ?? r.name_en),
          on_hand: Number(r.on_hand),
          min_stock: Number(r.min_stock),
          unit: r.unit,
        })),
      };
    },
  }),

  find_product: tool({
    description:
      "Find a product by part of its name (Arabic or English), SKU or barcode: price, stock on hand, minimum stock.",
    input: z.strictObject({
      query: z
        .string()
        .trim()
        .min(1)
        .max(60)
        .describe("Words from the name, a SKU or a barcode"),
      limit: limit(10, 5),
    }),
    async run(ctx, input, shop) {
      // One more than asked: then we know whether more matched.
      const found = (await call(ctx, "ai_find_product", {
        p_query: input.query,
        p_limit: input.limit + 1,
      })) as ProductRow[];
      const rows = found.slice(0, input.limit);
      const money = moneyOf(shop);
      return {
        currency: shop.currency,
        ...(found.length > input.limit ? { more: true } : {}),
        matches: rows.map((r) => ({
          name: short(r.name_en ?? r.name_ar),
          name_ar: short(r.name_ar ?? r.name_en),
          sku: r.sku,
          barcode: r.barcode,
          price: money(r.sale_price),
          on_hand: Number(r.on_hand),
          min_stock: Number(r.min_stock),
          unit: r.unit,
          active: r.is_active,
        })),
      };
    },
  }),
};

type ToolName = keyof typeof tools;

/** For the Claude API's `tools` (T-AI-4). Generated from the zod schemas. */
export const toolDefinitions = (Object.keys(tools) as ToolName[]).map(
  (name) => {
    const schema = z.toJSONSchema(tools[name].input, {
      io: "input",
    }) as Record<string, unknown>;
    // The JSON Schema version line: Claude doesn't need it.
    delete schema.$schema;
    return {
      name,
      description: tools[name].description,
      input_schema: schema as {
        type: "object";
        additionalProperties: false;
      } & Record<string, unknown>,
    };
  },
);

/** Runs one tool for the verified Telegram user. Never throws. */
export async function runTool(
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  if (!Object.hasOwn(tools, name)) return { ok: false, error: "unknown_tool" };
  const t = tools[name as ToolName] as Tool<z.ZodType>;
  const parsed = t.input.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  try {
    const [shop] = (await call(ctx, "ai_shop", {})) as Shop[];
    if (!shop) return { ok: false, error: "not_linked" };
    return { ok: true, result: fit(await t.run(ctx, parsed.data, shop)) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("ai_not_linked"))
      return { ok: false, error: "not_linked" };
    // The tool and the error code only: a message can quote the owner's
    // words (PostgREST: "failed to parse filter (in.ear)").
    console.error("AI tool failed", {
      tool: name,
      error: error instanceof ToolDbError ? error.code : "unknown",
    });
    return { ok: false, error: "failed" };
  }
}

/** A database error, by code only (ai_not_linked for "no active link"). */
export class ToolDbError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The Supabase side: the secret-key client, the ai_* functions only. */
export function supabaseToolDb(client: () => SupabaseClient): ToolDb {
  return {
    async call(fn, args) {
      const { data, error } = await client().rpc(fn, args);
      if (error)
        throw new ToolDbError(
          error.message === "ai_not_linked"
            ? "ai_not_linked"
            : `${fn}: ${error.code}`,
        );
      return (data ?? []) as unknown[];
    },
  };
}

function call(ctx: ToolContext, fn: string, args: Record<string, unknown>) {
  return ctx.db.call(fn, { p_telegram_user_id: ctx.telegramUserId, ...args });
}

function moneyOf(shop: Shop) {
  const decimals = moneyDecimals(shop.currency);
  return (minor: number | string) => plainMoney(Number(minor), decimals);
}

/** Drops rows from the end of the result's list until it is under 2 KB. */
function fit(result: Record<string, unknown>): Record<string, unknown> {
  const size = (v: unknown) =>
    new TextEncoder().encode(JSON.stringify(v)).length;
  const key = Object.keys(result).find((k) => Array.isArray(result[k]));
  if (!key) return result;
  const list = [...(result[key] as unknown[])];
  let dropped = 0;
  const shaped = () => ({
    ...result,
    [key]: list,
    // "more: true" (find_product: we don't know how many) stays true.
    ...(dropped
      ? {
          more:
            result.more === true
              ? true
              : ((result.more as number) ?? 0) + dropped,
        }
      : {}),
  });
  while (list.length > 0 && size(shaped()) > MAX_BYTES) {
    list.pop();
    dropped++;
  }
  return shaped();
}

type SummaryRow = {
  key: string;
  label: string | null;
  label_ar: string | null;
  sales: number;
  profit: number | null;
  margin_pct: number | string | null;
  invoices: number;
};
type TopRow = {
  name_ar: string | null;
  name_en: string | null;
  qty: number | string;
  sales: number;
  profit: number | null;
};
type DebtRow = {
  name: string;
  balance: number;
  oldest_unpaid_days: number | null;
  total_balance: number;
  debtors: number;
};
type LowRow = {
  name_ar: string | null;
  name_en: string | null;
  unit: string;
  on_hand: number | string;
  min_stock: number | string;
};
type ProductRow = {
  name_ar: string | null;
  name_en: string | null;
  sku: string | null;
  barcode: string | null;
  unit: string;
  sale_price: number;
  min_stock: number | string;
  on_hand: number | string;
  is_active: boolean;
};
