import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asStorageUser,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-ACC-7: only the owner changes shop settings and the logo; members can
// see the logo; another shop can't touch or read it.
//   shop A: Ahmed (owner), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;

// The smallest valid PNG (1x1 pixel).
const png = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const logoOf = (shop: string) => `shop-logos/${shop}/logo`;

const shopRow = async (id: string) =>
  rowsOf(
    await asAdmin(
      "GET",
      `shops?select=name,currency,language,plan&id=eq.${id}`,
    ),
  )[0];

beforeAll(async () => {
  [ahmed, karim, mona] = await Promise.all(
    ["ahmed", "karim", "mona"].map((n) =>
      createUser(`settings-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Settings A ${run}` },
    { name: `Settings B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
});

afterAll(async () => {
  for (const shop of [shopA, shopB].filter(Boolean)) {
    await asStorageUser(null, "DELETE", logoOf(shop)); // ignored if refused
  }
  await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/shop-logos`,
    {
      method: "DELETE",
      headers: {
        apikey: process.env.SUPABASE_SECRET_KEY!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prefixes: [shopA, shopB].filter(Boolean).map((s) => `${s}/logo`),
      }),
    },
  );
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("shop settings: owner only", () => {
  it("1. the owner saves name, currency and language", async () => {
    const res = await asUser(ahmed, "PATCH", `shops?id=eq.${shopA}`, {
      name: `Renamed ${run}`,
      currency: "SAR",
      language: "en",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await shopRow(shopA)).toMatchObject({
      name: `Renamed ${run}`,
      currency: "SAR",
      language: "en",
    });
  });

  it("2. a cashier or another shop's owner can't change them", async () => {
    for (const user of [karim, mona]) {
      await asUser(user, "PATCH", `shops?id=eq.${shopA}`, { name: "Hacked" });
    }
    expect((await shopRow(shopA)).name).toBe(`Renamed ${run}`);
  });

  it("3. not even the owner can change the plan (billing comes in SO-M8)", async () => {
    const res = await asUser(ahmed, "PATCH", `shops?id=eq.${shopA}`, {
      plan: "pro",
    });
    expect([401, 403]).toContain(res.status);
    expect((await shopRow(shopA)).plan).toBe("free");
  });
});

describe("logo in Storage, under the shop's own folder", () => {
  it("4. the owner uploads a PNG to <shop_id>/logo", async () => {
    const res = await asStorageUser(ahmed, "POST", logoOf(shopA), {
      bytes: png,
      type: "image/png",
    });
    expect(res.status, res.body as string).toBe(200);
  });

  it("5. a member of the shop can see it, another shop can't", async () => {
    expect((await asStorageUser(karim, "GET", logoOf(shopA))).status).toBe(200);
    expect((await asStorageUser(mona, "GET", logoOf(shopA))).status).not.toBe(
      200,
    );
    expect((await asStorageUser(null, "GET", logoOf(shopA))).status).not.toBe(
      200,
    );
  });

  it("6. a cashier or another shop's owner can't upload or replace it", async () => {
    for (const user of [karim, mona]) {
      const res = await asStorageUser(user, "PUT", logoOf(shopA), {
        bytes: png,
        type: "image/png",
      });
      expect(res.status, user.email).not.toBe(200);
    }
  });

  it("7. a PDF or a file over 2 MB is refused by Storage itself", async () => {
    const pdf = await asStorageUser(ahmed, "PUT", logoOf(shopA), {
      bytes: new TextEncoder().encode("%PDF-1.4"),
      type: "application/pdf",
    });
    expect(pdf.status).not.toBe(200);

    const big = await asStorageUser(ahmed, "PUT", logoOf(shopA), {
      bytes: new Uint8Array(2 * 1024 * 1024 + 1),
      type: "image/png",
    });
    expect(big.status).not.toBe(200);
  });

  it("8. the owner can't write into another shop's folder", async () => {
    const res = await asStorageUser(ahmed, "POST", logoOf(shopB), {
      bytes: png,
      type: "image/png",
    });
    expect(res.status).not.toBe(200);
  });
});
