import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

// T-INV-1: the products and categories tables. Everyone in the shop reads
// them; owners and managers add and edit (products.manage); nobody deletes
// (archive instead); another shop sees and changes nothing.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)   shop B: Mona (owner)
// Needs the local database: `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string;
let categoryA: string, categoryB: string;

const product = (shopId: string, extra: Record<string, unknown> = {}) => ({
  shop_id: shopId,
  name_ar: "جراب آيفون 15",
  name_en: "iPhone 15 case",
  sale_price: 15000, // 150.00 EGP in piastres
  ...extra,
});

const productRow = async (id: string) =>
  rowsOf(await asAdmin("GET", `products?id=eq.${id}`))[0];

async function addAsAdmin(row: Record<string, unknown>) {
  const res = await asAdmin("POST", "products", row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }[])[0].id;
}

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["ahmed", "hoda", "karim", "mona"].map((n) =>
      createUser(`products-${run}-${n}@example.com`),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Products A ${run}` },
    { name: `Products B ${run}` },
  ]);
  [shopA, shopB] = (shops.body as { id: string }[]).map((s) => s.id);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  const categories = await asAdmin("POST", "categories", [
    { shop_id: shopA, name: "Cases" },
    { shop_id: shopB, name: "Lipstick" },
  ]);
  [categoryA, categoryB] = (categories.body as { id: string }[]).map(
    (c) => c.id,
  );
});

afterAll(async () => {
  // Deleting the shops removes their products and categories (cascade).
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("products: who can add, edit, read", () => {
  it("1. the owner adds a product in a category of the shop", async () => {
    const res = await asUser(
      ahmed,
      "POST",
      "products",
      product(shopA, {
        sku: `CASE-${run}`,
        barcode: `629${run}`,
        category_id: categoryA,
        unit: "piece",
        min_stock: 3,
      }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(rowsOf(res)[0]).toMatchObject({
      shop_id: shopA,
      is_active: true,
    });
  });

  it("2. a manager adds and edits products", async () => {
    const res = await asUser(hoda, "POST", "products", product(shopA));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = (res.body as { id: string }[])[0].id;

    const edit = await asUser(hoda, "PATCH", `products?id=eq.${id}`, {
      sale_price: 16000,
    });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect((await productRow(id)).sale_price).toBe(16000);
  });

  it("3. a cashier reads products but can't add or edit them", async () => {
    const id = await addAsAdmin(product(shopA, { name_en: `Read ${run}` }));

    const read = await asUser(karim, "GET", `products?id=eq.${id}`);
    expect(rowsOf(read)).toHaveLength(1);

    const add = await asUser(
      karim,
      "POST",
      "products",
      product(shopA),
      "return=minimal",
    );
    expect([401, 403]).toContain(add.status);

    await asUser(
      karim,
      "PATCH",
      `products?id=eq.${id}`,
      { sale_price: 1 },
      "return=minimal",
    );
    expect((await productRow(id)).sale_price).toBe(15000);
  });

  it("4. another shop's owner can't read, add to or edit my products", async () => {
    const id = await addAsAdmin(product(shopA, { name_en: `Mine ${run}` }));

    expect(rowsOf(await asUser(mona, "GET", `products?id=eq.${id}`))).toEqual(
      [],
    );
    const add = await asUser(
      mona,
      "POST",
      "products",
      product(shopA),
      "return=minimal",
    );
    expect([401, 403]).toContain(add.status);
    await asUser(
      mona,
      "PATCH",
      `products?id=eq.${id}`,
      { sale_price: 1 },
      "return=minimal",
    );
    expect((await productRow(id)).sale_price).toBe(15000);
  });

  it("5. nobody deletes a product, not even the owner (archive instead)", async () => {
    const id = await addAsAdmin(product(shopA));
    await asUser(
      ahmed,
      "DELETE",
      `products?id=eq.${id}`,
      undefined,
      "return=minimal",
    );
    expect(await productRow(id)).toBeDefined();

    const archive = await asUser(ahmed, "PATCH", `products?id=eq.${id}`, {
      is_active: false,
    });
    expect(archive.status, JSON.stringify(archive.body)).toBe(200);
    expect((await productRow(id)).is_active).toBe(false);
  });

  it("6. a product can't be moved to another shop", async () => {
    const id = await addAsAdmin(product(shopA));
    const res = await asUser(
      ahmed,
      "PATCH",
      `products?id=eq.${id}`,
      { shop_id: shopB },
      "return=minimal",
    );
    expect([401, 403]).toContain(res.status);
    expect((await productRow(id)).shop_id).toBe(shopA);
  });
});

describe("products: rules the database enforces", () => {
  it("7. a SKU is unique in my shop, but another shop may use it", async () => {
    const sku = `DUP-${run}`;
    await addAsAdmin(product(shopA, { sku }));

    const again = await asUser(
      ahmed,
      "POST",
      "products",
      product(shopA, { sku }),
    );
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain("products_shop_id_sku_key");

    const otherShop = await asUser(
      mona,
      "POST",
      "products",
      product(shopB, { sku }),
    );
    expect(otherShop.status, JSON.stringify(otherShop.body)).toBe(201);
  });

  it("8. a barcode is unique in my shop", async () => {
    const barcode = `999${run}`;
    await addAsAdmin(product(shopA, { barcode }));
    const again = await asUser(
      ahmed,
      "POST",
      "products",
      product(shopA, { barcode }),
    );
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain(
      "products_shop_id_barcode_key",
    );
  });

  it("9. a product can't use another shop's category", async () => {
    const res = await asUser(
      ahmed,
      "POST",
      "products",
      product(shopA, { category_id: categoryB }),
    );
    expect(res.status).toBe(409); // foreign key (shop_id, category_id)
  });

  it("10. bad values are refused: no name, negative price, unknown unit, untrimmed SKU", async () => {
    const bad = [
      { name_ar: null, name_en: null },
      { name_ar: "  ", name_en: "" },
      { sale_price: -1 },
      { min_stock: -1 },
      { unit: "dozen" },
      { sku: " CASE-1 " },
      { barcode: "" },
      // A scanner's Enter or Tab counts as untrimmed too (review I1).
      { sku: "CASE-1\n" },
      { barcode: "6291041500213\r\n" },
      { barcode: "\t6291041500213" },
      { name_ar: "\n", name_en: null },
    ];
    for (const extra of bad) {
      const res = await asUser(
        ahmed,
        "POST",
        "products",
        product(shopA, extra),
      );
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
  });

  it("11. money is whole piastres (no fractions)", async () => {
    const res = await asUser(
      ahmed,
      "POST",
      "products",
      product(shopA, { sale_price: 12.5 }),
    );
    expect(res.status).toBe(400);
  });
});

describe("categories", () => {
  it("12. owner and manager add categories; a cashier can't; names are unique per shop", async () => {
    for (const user of [ahmed, hoda]) {
      const res = await asUser(user, "POST", "categories", {
        shop_id: shopA,
        name: `Chargers ${user.id.slice(0, 4)} ${run}`,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const cashier = await asUser(
      karim,
      "POST",
      "categories",
      { shop_id: shopA, name: `Nope ${run}` },
      "return=minimal",
    );
    expect([401, 403]).toContain(cashier.status);

    const dup = await asUser(ahmed, "POST", "categories", {
      shop_id: shopA,
      name: "Cases",
    });
    expect(dup.status).toBe(409);

    // "Cases " would be a second "Cases": names are stored trimmed.
    const untrimmed = await asUser(ahmed, "POST", "categories", {
      shop_id: shopA,
      name: "Cases ",
    });
    expect(untrimmed.status).toBe(400);
  });

  it("13. everyone in the shop reads its categories; another shop doesn't", async () => {
    expect(
      rowsOf(await asUser(karim, "GET", `categories?id=eq.${categoryA}`)),
    ).toHaveLength(1);
    expect(
      rowsOf(await asUser(mona, "GET", `categories?id=eq.${categoryA}`)),
    ).toEqual([]);
  });

  it("14. another shop's owner and my cashier can't rename my category", async () => {
    for (const user of [mona, karim]) {
      await asUser(
        user,
        "PATCH",
        `categories?id=eq.${categoryA}`,
        { name: `Hacked ${run}` },
        "return=minimal",
      );
    }
    const [row] = rowsOf(
      await asAdmin("GET", `categories?select=name&id=eq.${categoryA}`),
    );
    expect(row.name).toBe("Cases");
  });
});

// T-INV-8: the cost price lives in product_costs, owner and manager only.
describe("product_costs: a cashier and another shop can't read cost", () => {
  const COST = 31337; // an odd number, easy to spot

  it("15. the cost column is gone from products, for everyone", async () => {
    for (const user of [ahmed, karim]) {
      const res = await asUser(user, "GET", "products?select=cost_price");
      expect(res.status).toBe(400);
    }
  });

  it("16. owner and manager read and edit the cost; a new product starts at 0", async () => {
    const id = await addAsAdmin(product(shopA, { name_en: `Cost ${run}` }));
    const start = rowsOf(
      await asUser(ahmed, "GET", `product_costs?product_id=eq.${id}`),
    );
    expect(start[0]).toMatchObject({ shop_id: shopA, cost_price: 0 });

    for (const user of [ahmed, hoda]) {
      const edit = await asUser(
        user,
        "PATCH",
        `product_costs?product_id=eq.${id}`,
        {
          cost_price: COST,
        },
      );
      expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    }
    const read = rowsOf(
      await asUser(hoda, "GET", `product_costs?product_id=eq.${id}`),
    );
    expect(read[0].cost_price).toBe(COST);
  });

  it("17. a cashier gets nothing from the cost table, can't write it, and the product embed has no cost", async () => {
    const id = await addAsAdmin(product(shopA, { name_en: `Hidden ${run}` }));
    await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: COST,
    });

    const res = await asUser(karim, "GET", "product_costs");
    expect(res.status).toBe(200);
    expect(rowsOf(res)).toEqual([]);
    expect(
      rowsOf(await asUser(karim, "GET", `product_costs?product_id=eq.${id}`)),
    ).toEqual([]);

    // The product itself is still readable, and carries no cost anywhere.
    const embed = await asUser(
      karim,
      "GET",
      `products?id=eq.${id}&select=name_en,sale_price,product_costs(cost_price)`,
    );
    expect(JSON.stringify(embed.body)).not.toContain(String(COST));

    await asUser(
      karim,
      "PATCH",
      `product_costs?product_id=eq.${id}`,
      { cost_price: 1 },
      "return=minimal",
    );
    const insert = await asUser(
      karim,
      "POST",
      "product_costs",
      { product_id: id, shop_id: shopA, cost_price: 1 },
      "return=minimal",
    );
    expect([401, 403, 409]).toContain(insert.status);
    expect(
      rowsOf(await asAdmin("GET", `product_costs?product_id=eq.${id}`))[0]
        .cost_price,
    ).toBe(COST);
  });

  it("18. another shop's owner can't read or change my product's cost", async () => {
    const id = await addAsAdmin(product(shopA, { name_en: `Theirs ${run}` }));
    await asAdmin("PATCH", `product_costs?product_id=eq.${id}`, {
      cost_price: COST,
    });

    expect(
      rowsOf(await asUser(mona, "GET", `product_costs?product_id=eq.${id}`)),
    ).toEqual([]);
    await asUser(
      mona,
      "PATCH",
      `product_costs?product_id=eq.${id}`,
      { cost_price: 1 },
      "return=minimal",
    );
    expect(
      rowsOf(await asAdmin("GET", `product_costs?product_id=eq.${id}`))[0]
        .cost_price,
    ).toBe(COST);
  });

  it("19. nobody deletes a cost row; it goes with its product", async () => {
    const id = await addAsAdmin(product(shopA, { name_en: `Del ${run}` }));
    await asUser(
      ahmed,
      "DELETE",
      `product_costs?product_id=eq.${id}`,
      undefined,
      "return=minimal",
    );
    expect(
      rowsOf(await asAdmin("GET", `product_costs?product_id=eq.${id}`)),
    ).toHaveLength(1);
  });
});
