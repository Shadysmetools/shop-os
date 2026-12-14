import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { normalizeSearchExamples } from "@/lib/products/normalize-search";
import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { contactSearchText } from "./contact-search";
import { SupabaseContactRepository } from "./supabase-contact-repository";

// T-CON-3 against the local database: contacts.search_text (SQL) is the same
// as contactSearchText (TypeScript), a shop of 5,000 contacts answers in
// under 300 ms, and search_contacts (which checks membership itself, not
// with RLS) gives an outsider nothing.
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let owner: TestUser, outsider: TestUser;
let shopId: string;

beforeAll(async () => {
  [owner, outsider] = await Promise.all(
    ["owner", "outsider"].map((n) =>
      createUser(`contact-search-${run}-${n}@example.com`),
    ),
  );
  [{ id: shopId }] = rowsOf(
    await asAdmin("POST", "shops", { name: `Contact Search ${run}` }),
  ) as { id: string }[];
  await asAdmin("POST", "shop_members", {
    shop_id: shopId,
    user_id: owner.id,
    role: "owner",
  });
});

afterAll(async () => {
  if (shopId) await asAdmin("DELETE", `shops?id=eq.${shopId}`);
  await Promise.all(
    [owner, outsider].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

it("search_text (SQL) = contactSearchText (TypeScript)", async () => {
  const names = [
    ...normalizeSearchExamples.map(([typed]) => typed),
    "محل ٢٤ - ۲۵",
    // Every mark removed and every space made plain, between two letters.
    ...[
      0x061c, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202e, 0x2060,
      0x2069, 0xfeff, 0x0009, 0x000a, 0x00a0, 0x2000, 0x200a, 0x202f, 0x205f,
      0x3000,
    ].map((code) => `أ${String.fromCodePoint(code)}  ب`),
  ].filter((name) => name.trim());
  const made = await asAdmin(
    "POST",
    "contacts?select=name,phone,search_text",
    names.map((name, n) => ({
      shop_id: shopId,
      name,
      phone:
        n === 0
          ? "+966501234567"
          : `+2012${String(90_000_000 + n).padStart(8, "0")}`,
    })),
  );
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  for (const row of rowsOf(made))
    expect(row.search_text).toBe(
      contactSearchText(row.name as string, row.phone as string),
    );
});

describe("a shop with 5,000 contacts", () => {
  it("3 letters, or part of a phone, answer in under 300 ms", async () => {
    const people = ["محمود", "منى", "سارة", "كريم", "حسن"];
    const made = await asAdmin(
      "POST",
      "contacts",
      Array.from({ length: 5000 }, (_, n) => ({
        shop_id: shopId,
        name: n === 2500 ? "أشرف الكهربائي" : `${people[n % 5]} ${n}`,
        phone: `+2010${String(n).padStart(8, "0")}`,
      })),
    );
    expect(made.status).toBe(201);

    const repo = new SupabaseContactRepository(
      createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
          global: { headers: { Authorization: `Bearer ${owner.token}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      ),
    );
    const timed = async (query: string) => {
      const started = performance.now();
      const found = await repo.search(shopId, {
        type: null,
        query,
        page: 1,
        pageSize: 25,
      });
      return { ...found, took: performance.now() - started };
    };
    await timed("warm-up"); // the first call opens the connection

    const rare = await timed("اشر");
    expect(rare.items.map((c) => c.name)).toEqual(["أشرف الكهربائي"]);
    const common = await timed("محم");
    expect(common.total).toBe(999);
    const phone = await timed("010 0000 2500");
    expect(phone.total).toBe(1);
    for (const { took } of [rare, common, phone])
      expect(took).toBeLessThan(300);
  });

  it("an outsider, or nobody, gets no contacts", async () => {
    const body = { p_shop_id: shopId, p_pattern: "%" };
    const mine = await asUser(owner, "POST", "rpc/search_contacts", body);
    expect(rowsOf(mine).length).toBeGreaterThan(0);
    const theirs = await asUser(outsider, "POST", "rpc/search_contacts", body);
    expect(theirs).toMatchObject({ status: 200, body: [] });
    const anon = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/search_contacts`,
      {
        method: "POST",
        headers: {
          apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    expect([401, 403, 404]).toContain(anon.status);
  });
});
