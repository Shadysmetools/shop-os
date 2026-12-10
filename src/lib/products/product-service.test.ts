import { beforeEach, describe, expect, it } from "vitest";

import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import { FakeProductRepository } from "./fake-product-repository";
import { looksLikeBarcode, ProductService } from "./product-service";

// T-INV-1: the service checks the input (same rules as the database), then
// saves through whichever repository it is given. Here: the in-memory fake,
// so no database is needed.

const shop = "shop-a";
const good = {
  nameAr: "جراب آيفون 15",
  nameEn: "iPhone 15 case",
  sku: "CASE-IP15-BLK",
  barcode: "6291041500213",
  categoryId: null,
  unit: "piece",
  costPrice: 8000,
  salePrice: 15000,
  minStock: 3,
};

let service: ProductService;
beforeEach(() => {
  service = new ProductService(new FakeProductRepository());
});

describe("ProductService.add", () => {
  it("1. saves a valid product; trims the scanner's space; empty codes become null", async () => {
    const result = await service.add(shop, {
      ...good,
      sku: " CASE-1 ",
      barcode: "6291041500213\n",
      nameEn: "",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.product).toMatchObject({
      sku: "CASE-1",
      barcode: "6291041500213",
      nameEn: null,
      isActive: true,
    });

    const empty = await service.add(shop, { ...good, sku: "", barcode: " " });
    expect(empty.ok && [empty.product.sku, empty.product.barcode]).toEqual([
      null,
      null,
    ]);
  });

  it("2. needs a name in Arabic or English", async () => {
    expect(
      await service.add(shop, { ...good, nameAr: " ", nameEn: "" }),
    ).toEqual({ ok: false, errors: { nameAr: "nameRequired" } });
  });

  it("3. prices are whole piastres, not negative", async () => {
    for (const salePrice of [-1, 12.5, "150"]) {
      const result = await service.add(shop, { ...good, salePrice });
      expect(result, String(salePrice)).toEqual({
        ok: false,
        errors: { salePrice: "priceInvalid" },
      });
    }
    expect(await service.add(shop, { ...good, costPrice: -5 })).toEqual({
      ok: false,
      errors: { costPrice: "priceInvalid" },
    });
  });

  it("4. unknown unit, negative minimum stock, too-long SKU are refused", async () => {
    expect(await service.add(shop, { ...good, unit: "dozen" })).toEqual({
      ok: false,
      errors: { unit: "unitInvalid" },
    });
    expect(await service.add(shop, { ...good, minStock: -1 })).toEqual({
      ok: false,
      errors: { minStock: "minStockInvalid" },
    });
    expect(await service.add(shop, { ...good, sku: "x".repeat(51) })).toEqual({
      ok: false,
      errors: { sku: "skuTooLong" },
    });
  });

  it("5. a SKU already used in my shop shows on the SKU field", async () => {
    await service.add(shop, good);
    expect(await service.add(shop, { ...good, barcode: "other" })).toEqual({
      ok: false,
      errors: { sku: "skuTaken" },
    });
    expect(await service.add(shop, { ...good, sku: "other" })).toEqual({
      ok: false,
      errors: { barcode: "barcodeTaken" },
    });
  });
});

describe("added after code review", () => {
  it("10. edit with an empty (undefined) field keeps the old value, never 0", async () => {
    const added = await service.add(shop, good);
    if (!added.ok) throw new Error("setup");
    const edited = await service.edit(shop, added.product.id, {
      costPrice: undefined,
      nameEn: undefined,
      salePrice: 16000,
    });
    expect(edited.ok && edited.product).toMatchObject({
      costPrice: 8000,
      nameEn: good.nameEn,
      salePrice: 16000,
    });
  });

  it("11. minimum stock has at most 3 decimals (the database keeps 3)", async () => {
    expect(await service.add(shop, { ...good, minStock: 2.5555 })).toEqual({
      ok: false,
      errors: { minStock: "minStockInvalid" },
    });
    const ok = await service.add(shop, { ...good, minStock: 2.555 });
    expect(ok.ok && ok.product.minStock).toBe(2.555);
  });
});

describe("ProductService.edit and archive", () => {
  it("6. edit changes what is given and keeps the rest", async () => {
    const added = await service.add(shop, good);
    if (!added.ok) throw new Error("setup");
    const edited = await service.edit(shop, added.product.id, {
      salePrice: 16000,
    });
    expect(edited.ok && edited.product).toMatchObject({
      salePrice: 16000,
      nameAr: good.nameAr,
      sku: good.sku,
    });
  });

  it("7. edit can't remove both names, and an unknown product is not found", async () => {
    const added = await service.add(shop, good);
    if (!added.ok) throw new Error("setup");
    expect(
      await service.edit(shop, added.product.id, { nameAr: "", nameEn: null }),
    ).toEqual({ ok: false, errors: { nameAr: "nameRequired" } });
    expect(await service.edit(shop, "nope", { salePrice: 1 })).toEqual({
      ok: false,
      errors: { form: "notFound" },
    });
  });

  it("8. archive hides the product from the list", async () => {
    const added = await service.add(shop, good);
    if (!added.ok) throw new Error("setup");
    expect((await service.archive(shop, added.product.id)).ok).toBe(true);
    expect(await service.list(shop)).toEqual([]);
    expect(await service.list(shop, { includeArchived: true })).toHaveLength(1);
  });
});

describe("messages", () => {
  it("9. every error key has an Arabic and an English message", () => {
    const keys = [
      "nameRequired",
      "nameTooLong",
      "skuTooLong",
      "barcodeTooLong",
      "categoryInvalid",
      "unitInvalid",
      "priceInvalid",
      "minStockInvalid",
      "skuTaken",
      "barcodeTaken",
      "categoryNotFound",
      "notFound",
    ];
    for (const key of keys) {
      expect(en.Products.errors, key).toHaveProperty(key);
      expect(ar.Products.errors, key).toHaveProperty(key);
    }
  });
});

describe("ProductService.search (input straight from the URL)", () => {
  beforeEach(async () => {
    for (const n of [1, 2, 3]) {
      await service.add(shop, {
        ...good,
        sku: `S-${n}`,
        barcode: null,
        nameEn: `Item ${n}`,
      });
    }
  });

  it("trims the query (a scanner adds Enter) and starts at page 1", async () => {
    const found = await service.search(shop, { q: " S-2\n" });
    expect(found.items.map((p) => p.sku)).toEqual(["S-2"]);
    expect(found).toMatchObject({ total: 1, page: 1, pageSize: 25 });
  });

  it.each([undefined, "", "0", "-2", "abc", "1.5", ["abc", "2"]])(
    "treats page %j as page 1",
    async (page) => {
      const found = await service.search(shop, { page });
      expect(found.page).toBe(1);
      expect(found.items).toHaveLength(3);
    },
  );

  it("reads a later page", async () => {
    const found = await service.search(shop, { page: "2" });
    expect(found).toMatchObject({ page: 2, items: [], total: 3 });
  });

  it("ignores a category that isn't a uuid", async () => {
    const found = await service.search(shop, { category: "not-a-uuid" });
    expect(found.total).toBe(3);
  });

  it("cuts a very long query to 100 characters", async () => {
    const found = await service.search(shop, { q: "x".repeat(500) });
    expect(found.query).toHaveLength(100);
  });
});

describe("ProductService.search: odd characters in the URL", () => {
  it("drops control characters (a NUL would make the database refuse the query)", async () => {
    const found = await service.search(shop, { q: "S-\u00001\u0007" });
    expect(found.query).toBe("S-1");
  });
});

describe("ProductService.findByBarcode (T-INV-7)", () => {
  it("a scan with the scanner's trailing space or Enter still finds it", async () => {
    await service.add(shop, good);
    expect(
      (await service.findByBarcode(shop, " 6291041500213\n"))?.nameEn,
    ).toBe("iPhone 15 case");
  });

  it("empty text finds nothing (and doesn't match products with no barcode)", async () => {
    await service.add(shop, { ...good, barcode: "" });
    expect(await service.findByBarcode(shop, "  ")).toBe(null);
  });
});

describe("looksLikeBarcode", () => {
  it.each([
    ["6291041500213", true],
    [" 12345678 ", true],
    ["1234", true],
    ["123", false], // too short to be a code
    ["1".repeat(51), false], // longer than a barcode may be
    ["شاحن", false],
    ["CASE-IP15", false],
    ["12 34", false],
    ["", false],
  ])("%j → %s", (text, expected) => {
    expect(looksLikeBarcode(text)).toBe(expected);
  });
});

describe("ProductService.add with an opening quantity (T-UX-4)", () => {
  it("passes it to the repository, saved with the product", async () => {
    const repo = new FakeProductRepository();
    const result = await new ProductService(repo).add(shop, good, 7);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(repo.openingStockOf(result.product.id)).toBe(7);
  });

  it("a refused opening quantity shows on its own field", async () => {
    expect(await service.add(shop, good, 2.5)).toEqual({
      ok: false,
      errors: { openingStock: "openingWholeUnits" },
    });
    expect(
      await service.add(shop, { ...good, sku: null, barcode: null }, -1),
    ).toEqual({ ok: false, errors: { openingStock: "openingInvalid" } });
  });

  it("every opening error has a message in Arabic and English", () => {
    for (const key of ["openingInvalid", "openingWholeUnits"]) {
      expect(ar.Products.errors).toHaveProperty(key);
      expect(en.Products.errors).toHaveProperty(key);
    }
  });
});

describe("the fake agrees with the database on 3 decimals (T-UX-4)", () => {
  it("1.005 kg is a valid opening quantity", async () => {
    const repo = new FakeProductRepository();
    const result = await new ProductService(repo).add(
      shop,
      { ...good, unit: "kg" },
      1.005,
    );
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(repo.openingStockOf(result.product.id)).toBe(1.005);
  });
});
