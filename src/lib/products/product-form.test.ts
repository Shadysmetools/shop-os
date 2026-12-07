import { beforeEach, describe, expect, it } from "vitest";

import { FakeProductRepository } from "./fake-product-repository";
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
