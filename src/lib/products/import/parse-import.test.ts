import { describe, expect, it } from "vitest";

import { decodeCsv, MAX_IMPORT_ROWS, parseImport } from "./parse-import";

// T-INV-5: a product list from Excel → rows ready to import, each with its
// exact problems. Same rules as the product form (productInputSchema).

const en =
  "name_ar,name_en,sku,barcode,unit,sale_price,cost_price,min_stock,opening_stock";
const ar =
  "الاسم بالعربي,الاسم بالإنجليزي,كود المنتج,الباركود,الوحدة,سعر البيع,سعر التكلفة,أقل كمية,الكمية الحالية";
const none = { skus: new Set<string>(), barcodes: new Set<string>() };
const parse = (text: string, existing = none) => parseImport(text, 2, existing);

describe("parseImport", () => {
  it("a good row becomes a product with opening stock (Arabic headers and values)", () => {
    const result = parse(
      `${ar}\nشاحن سامسونج,Samsung charger,CHG-1,6221234567890,قطعة,١٥٠,"120.50",2,10`,
    );
    expect(result.error).toBeUndefined();
    expect(result.rows).toEqual([
      {
        line: 2,
        errors: [],
        // What the file says, for the preview (even for rows with errors).
        cells: {
          nameAr: "شاحن سامسونج",
          nameEn: "Samsung charger",
          sku: "CHG-1",
          barcode: "6221234567890",
          unit: "قطعة",
          salePrice: "١٥٠",
          costPrice: "120.50",
          minStock: "2",
          openingStock: "10",
        },
        product: {
          nameAr: "شاحن سامسونج",
          nameEn: "Samsung charger",
          sku: "CHG-1",
          barcode: "6221234567890",
          unit: "piece",
          salePrice: 15000,
          costPrice: 12050,
          minStock: 2,
          openingStock: 10,
        },
      },
    ]);
  });

  it("English headers, any order, extra columns ignored; empty optional cells are fine", () => {
    const result = parse(
      "sale_price,notes,name_en,unit\n25,whatever,Cable,KG\n",
    );
    expect(result.rows[0]).toMatchObject({
      errors: [],
      product: {
        nameEn: "Cable",
        nameAr: null,
        sku: null,
        unit: "kg",
        salePrice: 2500,
        costPrice: 0,
        minStock: 0,
        openingStock: 0,
      },
    });
  });

  it("every problem in a row, as keys under Products.errors", () => {
    const rows = parse(
      [
        en,
        ",,,,,10,,,", // no name
        "Cable,,,,,,,,", // no sale price
        "Cable,,,,,12.5.0,abc,-1,", // bad prices, bad minimum
        "Cable,,,,bottle,10,,,", // unknown unit
        "Cable,,,,piece,10,,,2.5", // pieces are whole
        "Cable,,,,kg,10,,,-3", // negative opening stock
        "Oil,,,,liter,10,,,1.25", // fine: liters can be decimal
      ].join("\n"),
    ).rows;
    expect(rows.map((r) => [r.line, r.errors])).toEqual([
      [2, ["nameRequired"]],
      [3, ["salePriceRequired"]],
      [4, ["salePriceInvalid", "costPriceInvalid", "minStockInvalid"]],
      [5, ["unitInvalid"]],
      [6, ["openingStockWhole"]],
      [7, ["openingStockInvalid"]],
      [8, []],
    ]);
    expect(rows[0].product).toBeNull();
    expect(rows[6].product).not.toBeNull();
  });

  it("a SKU or barcode twice in the file: the later rows are errors", () => {
    const rows = parse(
      [en, "A,,S1,B1,,1,,,", "B,,s1,B2,,1,,,", "C,,S2,B1,,1,,,"].join("\n"),
    ).rows;
    expect(rows.map((r) => r.errors)).toEqual([
      [],
      ["skuInFile"],
      ["barcodeInFile"],
    ]);
  });

  it("a SKU or barcode the shop already uses: an error", () => {
    const rows = parse([en, "A,,OLD,,,1,,,", "B,,,999,,1,,,"].join("\n"), {
      skus: new Set(["old"]),
      barcodes: new Set(["999"]),
    }).rows;
    expect(rows.map((r) => r.errors)).toEqual([["skuTaken"], ["barcodeTaken"]]);
  });

  it("semicolons (Excel in some languages) and blank lines work", () => {
    const rows = parse(`name_en;sale_price\n\nTea;5\n;\n`).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].product?.salePrice).toBe(500);
  });

  it("whole-file problems: empty, no name or price column, too many rows", () => {
    expect(parse("").error).toBe("empty");
    expect(parse("name_en\n").error).toBe("empty");
    expect(parse("sku,sale_price\nX,1").error).toBe("missingColumns");
    expect(parse("name_en,unit\nX,kg").error).toBe("missingColumns");
    const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => "x,1");
    expect(parse(`name_en,sale_price\n${many.join("\n")}`).error).toBe(
      "tooManyRows",
    );
  });
});

describe("decodeCsv", () => {
  const utf8 = (text: string) => new TextEncoder().encode(text);

  it("UTF-8, with Excel's BOM removed", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("الاسم,x")]);
    expect(decodeCsv(bytes)).toBe("الاسم,x");
  });

  it("Excel's older Arabic encoding (Windows-1256)", () => {
    // "شاي" in Windows-1256: ش=0xD4, ا=0xC7, ي=0xED
    expect(decodeCsv(new Uint8Array([0xd4, 0xc7, 0xed]))).toBe("شاي");
  });
});

// The downloadable templates (public/templates) must import cleanly.
describe("the template files", () => {
  it.each(["ar", "en"])(
    "products-template-%s.csv: 2 good rows",
    async (lang) => {
      const { readFileSync } = await import("node:fs");
      const bytes = readFileSync(
        `public/templates/products-template-${lang}.csv`,
      );
      const result = parse(decodeCsv(new Uint8Array(bytes)));
      expect(result.error).toBeUndefined();
      expect(result.rows.map((r) => r.errors)).toEqual([[], []]);
      expect(result.rows[1].product).toMatchObject({
        nameAr: "زيت زيتون",
        unit: "liter",
        salePrice: 9550,
        openingStock: 4.5,
      });
    },
  );
});

// Review fixes.
describe("parseImport: what Excel really does", () => {
  it("row numbers are the file's own lines, after blank lines and a cell over two lines", () => {
    const rows = parse(
      `name_en,sale_price,sku\n\nTea,,A\n"Two\nlines",5,B\nCoffee,,C\n`,
    ).rows;
    expect(rows.map((r) => [r.line, r.errors])).toEqual([
      [3, ["salePriceRequired"]],
      [4, []],
      [6, ["salePriceRequired"]],
    ]);
  });

  it("a barcode or SKU Excel turned into 6.22123E+12: says how to fix it", () => {
    const rows = parse(
      `name_en,sale_price,barcode,sku\nTea,5,6.22123E+12,1E+5\n`,
    ).rows;
    expect(rows[0].errors).toEqual(["skuScientific", "barcodeScientific"]);
  });

  it("a quote that never closes: the whole file is refused", () => {
    expect(parse(`name_en,sale_price\n"Tea,5\nCoffee,6\n`).error).toBe(
      "badQuotes",
    );
  });
});
