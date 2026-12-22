import { beforeEach, describe, expect, it } from "vitest";

import { FakeProductRepository } from "./fake-product-repository";
import { toMoneyInput } from "@/lib/pricing";

import { readProductForm, saveProduct } from "./product-form";
import { ProductService } from "./product-service";

// T-INV-2: what the add/edit form sends (text from inputs) → a product.
// Prices are typed in pounds ("150.00") and saved in piastres (15000).

const shop = "shop-a";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  const all = {
    nameAr: "",
    nameEn: "iPhone 15 case, black",
    sku: "CASE-IP15-BLK",
    barcode: "",
    categoryId: "",
    unit: "piece",
    costPrice: "80",
    salePrice: "150.00",
    minStock: "2",
    ...fields,
  };
  for (const [key, value] of Object.entries(all)) data.set(key, value);
  return data;
};

describe("readProductForm", () => {
  it("turns typed prices into piastres and min stock into a number", () => {
    const { input, errors } = readProductForm(
      form({ costPrice: "٨٠٫٥", salePrice: "150", minStock: "2.5" }),
      2,
    );
    expect(errors).toEqual({});
    expect(input).toMatchObject({
      costPrice: 8050,
      salePrice: 15000,
      minStock: 2.5,
      nameEn: "iPhone 15 case, black",
    });
  });

  it("min stock accepts a comma as the decimal mark, like prices", () => {
    expect(readProductForm(form({ minStock: "1,5" }), 2).input.minStock).toBe(
      1.5,
    );
    expect(readProductForm(form({ minStock: "1,500" }), 2).errors).toEqual({
      minStock: "minStockInvalid",
    });
  });

  it("empty prices and min stock mean 0", () => {
    const { input } = readProductForm(
      form({ costPrice: "", salePrice: " ", minStock: "" }),
      2,
    );
    expect(input).toMatchObject({ costPrice: 0, salePrice: 0, minStock: 0 });
  });

  it.each([
    ["costPrice", "-5", "priceInvalid"],
    ["salePrice", "abc", "priceInvalid"],
    ["salePrice", "1,000", "priceInvalid"],
    ["minStock", "-1", "minStockInvalid"],
    ["minStock", "lots", "minStockInvalid"],
  ])("%s %j is an error (%s)", (field, value, key) => {
    expect(readProductForm(form({ [field]: value }), 2).errors).toEqual({
      [field]: key,
    });
  });

  it("uses the shop currency's decimals (KWD has 3)", () => {
    expect(
      readProductForm(form({ salePrice: "1.250" }), 3).input,
    ).toMatchObject({ salePrice: 1250 });
    expect(readProductForm(form({ salePrice: "1.250" }), 2).errors).toEqual({
      salePrice: "priceInvalid",
    });
  });
});

describe("saveProduct", () => {
  let service: ProductService;
  beforeEach(() => {
    service = new ProductService(new FakeProductRepository());
  });

  it("adds a product", async () => {
    const result = await saveProduct(service, shop, form({}), 2);
    expect(result.ok).toBe(true);
    expect((await service.search(shop, {})).items[0]).toMatchObject({
      sku: "CASE-IP15-BLK",
      salePrice: 15000,
      costPrice: 8000,
    });
  });

  it("saves a price below cost (the form only warns)", async () => {
    const result = await saveProduct(
      service,
      shop,
      form({ costPrice: "200", salePrice: "150" }),
      2,
    );
    expect(result.ok).toBe(true);
  });

  it("returns field errors: SKU already used, no name, bad price", async () => {
    await saveProduct(service, shop, form({}), 2);
    expect(await saveProduct(service, shop, form({}), 2)).toEqual({
      ok: false,
      errors: { sku: "skuTaken" },
    });
    expect(
      await saveProduct(service, shop, form({ nameEn: "", sku: "X" }), 2),
    ).toEqual({ ok: false, errors: { nameAr: "nameRequired" } });
    expect(
      await saveProduct(service, shop, form({ salePrice: "x", sku: "Y" }), 2),
    ).toEqual({ ok: false, errors: { salePrice: "priceInvalid" } });
  });

  it("edits a product by id", async () => {
    const added = await saveProduct(service, shop, form({}), 2);
    if (!added.ok) throw new Error("setup");
    const edited = await saveProduct(
      service,
      shop,
      form({ salePrice: "175.50" }),
      2,
      added.product.id,
    );
    expect(edited.ok && edited.product.salePrice).toBe(17550);
  });

  it("editing a product that isn't there is a form error", async () => {
    expect(
      await saveProduct(service, shop, form({}), 2, crypto.randomUUID()),
    ).toEqual({ ok: false, errors: { form: "notFound" } });
  });
});

describe("saveProduct when editing (review follow-ups)", () => {
  const category = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  let service: ProductService;
  beforeEach(() => {
    service = new ProductService(
      new FakeProductRepository({
        categories: [{ shopId: shop, id: category }],
      }),
    );
  });

  it("saving the edit form unchanged keeps every value (prices round-trip)", async () => {
    for (const decimals of [2, 3]) {
      const added = await saveProduct(
        service,
        shop,
        form({ sku: `RT-${decimals}`, costPrice: "80.5", salePrice: "150.25" }),
        decimals,
      );
      if (!added.ok) throw new Error(JSON.stringify(added.errors));
      const p = added.product;
      // What the edit page fills in (product-form.tsx), sent back as is.
      const again = await saveProduct(
        service,
        shop,
        form({
          nameAr: p.nameAr ?? "",
          nameEn: p.nameEn ?? "",
          sku: p.sku ?? "",
          barcode: p.barcode ?? "",
          categoryId: p.categoryId ?? "",
          unit: p.unit,
          costPrice: toMoneyInput(p.costPrice ?? 0, decimals),
          salePrice: toMoneyInput(p.salePrice, decimals),
          minStock: String(p.minStock),
        }),
        decimals,
        p.id,
      );
      expect(again).toEqual({ ok: true, product: p });
    }
  });

  it("clearing the barcode and category saves them as empty (null)", async () => {
    const added = await saveProduct(
      service,
      shop,
      form({ barcode: "629100", categoryId: category }),
      2,
    );
    if (!added.ok) throw new Error(JSON.stringify(added.errors));
    const edited = await saveProduct(
      service,
      shop,
      form({ barcode: "", categoryId: "" }),
      2,
      added.product.id,
    );
    expect(edited.ok && edited.product).toMatchObject({
      barcode: null,
      categoryId: null,
    });
  });

  it("keeps the default supplier, clears it, refuses one not from the list (T-PUR-1)", async () => {
    const supplier = crypto.randomUUID();
    const added = await saveProduct(
      service,
      shop,
      form({ defaultSupplierId: supplier }),
      2,
    );
    if (!added.ok) throw new Error(JSON.stringify(added.errors));
    expect(added.product.defaultSupplierId).toBe(supplier);
    const cleared = await saveProduct(
      service,
      shop,
      form({ defaultSupplierId: "" }),
      2,
      added.product.id,
    );
    expect(cleared.ok && cleared.product.defaultSupplierId).toBeNull();
    expect(
      await saveProduct(service, shop, form({ defaultSupplierId: "x" }), 2),
    ).toEqual({ ok: false, errors: { defaultSupplierId: "supplierInvalid" } });
  });

  it("an id that isn't a product (or is another shop's) is notFound", async () => {
    const other = await saveProduct(service, "shop-b", form({}), 2);
    if (!other.ok) throw new Error("setup");
    for (const id of ["not-a-uuid", other.product.id]) {
      expect(await saveProduct(service, shop, form({}), 2, id)).toEqual({
        ok: false,
        errors: { form: "notFound" },
      });
    }
  });
});

describe("the opening quantity (T-UX-4)", () => {
  const added = async (fields: Record<string, string>, id?: string) => {
    const repo = new FakeProductRepository();
    const service = new ProductService(repo);
    let editId = id;
    if (id === "existing") {
      const made = await service.add(shop, {
        nameEn: "Old",
        unit: "piece",
        costPrice: 0,
        salePrice: 100,
      });
      if (!made.ok) throw new Error("setup");
      editId = made.product.id;
    }
    const result = await saveProduct(service, shop, form(fields), 2, editId);
    return { repo, result };
  };

  it("is read like other quantities (Arabic digits, decimal comma) and saved with the product", async () => {
    const { repo, result } = await added({ openingStock: "١٢" });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(repo.openingStockOf(result.product.id)).toBe(12);

    const kg = await added({ unit: "kg", openingStock: "2,5" });
    if (!kg.result.ok) throw new Error(JSON.stringify(kg.result.errors));
    expect(kg.repo.openingStockOf(kg.result.product.id)).toBe(2.5);
  });

  it("empty means 0: no stock line", async () => {
    const { repo, result } = await added({ openingStock: "" });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(repo.openingStockOf(result.product.id)).toBe(0);
  });

  it("not a number: an error on its field, nothing saved", async () => {
    const { result } = await added({ openingStock: "abc" });
    expect(result).toEqual({
      ok: false,
      errors: { openingStock: "openingInvalid" },
    });
  });

  it("checked in the browser too: 2.5 pieces", () => {
    expect(readProductForm(form({ openingStock: "2.5" }), 2).errors).toEqual({
      openingStock: "openingWholeUnits",
    });
    expect(
      readProductForm(form({ unit: "kg", openingStock: "2.5" }), 2).errors,
    ).toEqual({});
  });

  it("editing ignores it (stock changes go through Adjust stock)", async () => {
    const { repo, result } = await added({ openingStock: "9" }, "existing");
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(repo.openingStockOf(result.product.id)).toBe(0);
  });
});

describe("the opening quantity, review fixes (T-UX-4)", () => {
  it("too big for the ledger: its own field error, not a general one", () => {
    expect(
      readProductForm(form({ openingStock: "1000000000" }), 2).errors,
    ).toEqual({ openingStock: "openingInvalid" });
    expect(
      readProductForm(form({ openingStock: "999999999" }), 2).errors,
    ).toEqual({});
  });
});
