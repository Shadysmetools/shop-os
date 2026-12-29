import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { runTool, supabaseToolDb, type ToolContext } from "./tools";

// T-AI-3: the tools against the local database, through the same secret-key
// client the webhook uses. Their numbers must be the REP-1 report functions'
// numbers for the linked owner. Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser, other: TestUser;
let shopId: string, otherShopId: string;
const telegramId = String(
  7_100_000_000 + Math.floor(Math.random() * 1_000_000_000),
);
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
}).format(new Date());

const secret = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const ctx: ToolContext = {
  telegramUserId: telegramId,
  db: supabaseToolDb(() => secret),
};
const tool = async (name: string, input: unknown) => {
  const out = await runTool(name, input, ctx);
  if (!out.ok) throw new Error(`${name}: ${out.error}`);
  return out.result as Record<string, unknown>;
};
const report = async (fn: string, body: Record<string, unknown>) => {
  const res = await asUser(owner, "POST", `rpc/${fn}`, body);
  expect([200, 204], JSON.stringify(res.body)).toContain(res.status);
  return res.body as Record<string, unknown>[];
};
const egp = (minor: number) => (minor / 100).toFixed(2);

async function shopWithData(user: TestUser, name: string) {
  const id = rowsOf(await asAdmin("POST", "shops", { name }))[0].id as string;
  await asAdmin("POST", "shop_members", {
    shop_id: id,
    user_id: user.id,
    role: "owner",
  });
  const products = [];
  for (const [en, price, cost, stock, min] of [
    ["Charger", 25000, 15000, 20, 0],
    ["Cable", 5000, 2000, 3, 5],
  ] as const) {
    const [p] = rowsOf(
      await asAdmin("POST", "products", {
        shop_id: id,
        name_en: `${en} ${run}`,
        name_ar: `${en} ع`,
        sku: `${en}-${run}`,
        sale_price: price,
        min_stock: min,
      }),
    );
    await asAdmin("PATCH", `product_costs?product_id=eq.${p.id}`, {
      cost_price: cost,
    });
    await asAdmin("POST", "stock_movements", {
      shop_id: id,
      product_id: p.id,
      type: "opening",
      qty: stock,
    });
    products.push(p.id as string);
  }
  return { id, products };
}

beforeAll(async () => {
  [owner, other] = await Promise.all([
    createUser(`ai-${run}-owner@example.com`, "Omar Owner"),
    createUser(`ai-${run}-other@example.com`, "Other Owner"),
  ]);
  const mine = await shopWithData(owner, `AI ${run}`);
  shopId = mine.id;
  otherShopId = (await shopWithData(other, `AI other ${run}`)).id;

  // Two sales today, a customer who owes, and a low product.
  for (const [product, qty, total] of [
    [mine.products[0], 2, 50000],
    [mine.products[1], 1, 5000],
  ] as const) {
    const res = await asUser(owner, "POST", "rpc/quick_sale", {
      p_shop_id: shopId,
      p_id: crypto.randomUUID(),
      p_lines: [{ product_id: product, qty }],
      p_total: total,
    });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  }
  const [customer] = rowsOf(
    await asAdmin("POST", "contacts", {
      shop_id: shopId,
      name: `Mahmoud ${run}`,
      phone: "+201000000123",
    }),
  );
  await report("set_contact_opening_balance", {
    p_shop_id: shopId,
    p_contact_id: customer.id,
    p_amount: 120000,
    p_seen: null,
  });
  await report("sync_stock_alert", { p_product_id: mine.products[1] });

  // Link the Telegram user to this shop (T-AI-2).
  const code = (
    await report("create_telegram_link_code", { p_shop_id: shopId })
  )[0].code;
  const linked = await asAdmin("POST", "rpc/link_telegram_chat", {
    p_code: code,
    p_telegram_user_id: telegramId,
    p_chat_id: telegramId,
    p_username: null,
  });
  expect((linked.body as { status: string }[])[0].status).toBe("linked");
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=in.(${shopId},${otherShopId})`);
  await Promise.all([owner, other].map((u) => deleteUser(u.id)));
});

describe("the same numbers as the report functions (REP-1)", () => {
  it("sales_summary, by product", async () => {
    const expected = await report("report_sales_summary", {
      p_shop_id: shopId,
      p_from: today,
      p_to: today,
      p_group_by: "product",
    });
    const out = await tool("sales_summary", {
      from: today,
      to: today,
      group_by: "product",
    });
    expect(out.rows).toEqual(
      expected.map((r) => ({
        name: r.label,
        name_ar: r.label_ar,
        sales: egp(r.sales as number),
        profit: egp(r.profit as number),
        margin_pct: Number(r.margin_pct),
        invoices: Number(r.invoices),
      })),
    );
    expect(expected.length).toBe(2);
  });

  it("sales_summary by day: each row says its day", async () => {
    const out = await tool("sales_summary", {
      from: today,
      to: today,
      group_by: "day",
    });
    expect(out.rows).toEqual([
      expect.objectContaining({ date: today, sales: "550.00", invoices: 2 }),
    ]);
  });

  it("sales_summary total: today's sales are 550.00", async () => {
    const out = await tool("sales_summary", { from: today, to: today });
    expect((out.rows as { sales: string }[])[0].sales).toBe("550.00");
  });

  it("top_products", async () => {
    const expected = await report("report_top_products", {
      p_shop_id: shopId,
      p_from: today,
      p_to: today,
      p_sort: "profit",
      p_limit: 5,
    });
    const out = await tool("top_products", {
      from: today,
      to: today,
      sort: "profit",
    });
    expect(
      (out.rows as { name: string; sales: string }[]).map((r) => [
        r.name,
        r.sales,
      ]),
    ).toEqual(expected.map((r) => [r.name_en, egp(r.sales as number)]));
  });

  it("receivables", async () => {
    const [first] = await report("report_receivables", {
      p_shop_id: shopId,
      p_limit: 5,
    });
    const out = await tool("receivables", {});
    expect(out.total_owed).toBe(egp(first.total_balance as number));
    expect(out.top).toEqual([
      {
        name: `Mahmoud ${run}`,
        owes: "1200.00",
        oldest_unpaid_days: first.oldest_unpaid_days,
      },
    ]);
  });

  it("low_stock", async () => {
    const expected = await report("open_stock_alerts", { p_shop_id: shopId });
    const out = await tool("low_stock", {});
    expect(out.count).toBe(expected.length);
    expect(out.items).toEqual([
      {
        name: `Cable ${run}`,
        name_ar: "Cable ع",
        on_hand: 2,
        min_stock: 5,
        unit: "piece",
      },
    ]);
  });

  it("find_product: by name or SKU, with today's stock", async () => {
    for (const query of [`charger ${run}`, `Charger-${run}`]) {
      const out = await tool("find_product", { query });
      expect(out.matches).toEqual([
        expect.objectContaining({
          name: `Charger ${run}`,
          price: "250.00",
          on_hand: 18,
          active: true,
        }),
      ]);
    }
    expect((await tool("find_product", { query: "%" })).matches).toEqual([]);
  });

  it("find_product: words that look like API filters are just words (review #208)", async () => {
    // Sent in a URL (GET), "in.ear" was read as a filter and the call failed.
    for (const query of ["in.ear", "eq.5", "not.a.b", "x&p_limit=99"]) {
      expect(await runTool("find_product", { query }, ctx), query).toEqual({
        ok: true,
        result: { currency: "EGP", matches: [] },
      });
    }
  });

  it("find_product: a query that is only a tatweel or a harakah finds nothing, not everything", async () => {
    for (const query of ["ـ", "\u064E"])
      expect((await tool("find_product", { query })).matches).toEqual([]);
  });

  it("every result is under 2 KB", async () => {
    for (const [name, input] of [
      ["sales_summary", { from: today, to: today, group_by: "product" }],
      ["top_products", { from: today, to: today, limit: 10 }],
      ["receivables", { limit: 10 }],
      ["low_stock", { limit: 20 }],
      ["find_product", { query: run, limit: 10 }],
    ] as const)
      expect(
        new TextEncoder().encode(JSON.stringify(await tool(name, input)))
          .length,
      ).toBeLessThan(2048);
  });
});

describe("only the linked shop", () => {
  it("never shows the other shop's products, whatever is searched", async () => {
    const out = await tool("find_product", { query: "Charger" });
    expect(JSON.stringify(out)).not.toContain("other");
    expect((out.matches as unknown[]).length).toBe(1);
  });

  it("an owner who becomes a cashier gets not_linked (and back as owner: works again)", async () => {
    // A shop keeps at least one owner: add a second one first.
    await asAdmin("POST", "shop_members", {
      shop_id: shopId,
      user_id: other.id,
      role: "owner",
    });
    const setRole = (role: string) =>
      asAdmin(
        "PATCH",
        `shop_members?shop_id=eq.${shopId}&user_id=eq.${owner.id}`,
        { role },
      );
    expect(rowsOf(await setRole("cashier"))).toHaveLength(1);
    const demoted = await runTool("low_stock", {}, ctx);
    expect(rowsOf(await setRole("owner"))).toHaveLength(1);
    await asAdmin(
      "DELETE",
      `shop_members?shop_id=eq.${shopId}&user_id=eq.${other.id}`,
    );
    expect(demoted).toEqual({ ok: false, error: "not_linked" });
  });

  it("a Telegram user who isn't linked gets not_linked", async () => {
    const stranger: ToolContext = { telegramUserId: "1", db: ctx.db };
    expect(await runTool("low_stock", {}, stranger)).toEqual({
      ok: false,
      error: "not_linked",
    });
  });

  it("after Unlink: not_linked", async () => {
    await report("unlink_telegram", { p_shop_id: shopId });
    expect(await runTool("receivables", {}, ctx)).toEqual({
      ok: false,
      error: "not_linked",
    });
  });

  it("a logged-in user or a visitor can't call the ai_ functions", async () => {
    for (const user of [owner, null]) {
      const res = await asUser(user, "POST", "rpc/ai_low_stock", {
        p_telegram_user_id: telegramId,
      });
      expect(res.status, JSON.stringify(res.body)).not.toBe(200);
    }
  });
});
