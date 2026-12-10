import Papa from "papaparse";

import { units, type Unit } from "@/lib/products/product-repository";
import { parseQuantity } from "@/lib/products/product-form";
import { parseMoney } from "@/lib/pricing";
import { productInputSchema } from "@/lib/validation/products";

// T-INV-5: a product list exported from Excel → rows ready to import, each
// with its exact problems (keys under Products.errors). Plain TypeScript:
// no database here. The caller passes the shop's SKUs and barcodes so a
// row can say "already used".

export const MAX_IMPORT_ROWS = 5000;

export type ImportProduct = {
  nameAr: string | null;
  nameEn: string | null;
  sku: string | null;
  barcode: string | null;
  unit: Unit;
  salePrice: number; // piastres
  costPrice: number; // piastres
  minStock: number;
  openingStock: number; // 0 = no opening movement
};

export type ImportRow = {
  line: number; // the row number in the file (the header is line 1)
  errors: string[];
  cells: Record<ImportColumn, string>; // what the file says, for the preview
  product: ImportProduct | null; // null when there are errors
};

export type ParsedImport = {
  rows: ImportRow[];
  error?: "empty" | "missingColumns" | "tooManyRows" | "badQuotes";
};

/** Each column, with the header names we accept (English and Arabic). */
const columns = {
  nameAr: ["name_ar", "الاسم بالعربي"],
  nameEn: ["name_en", "الاسم بالإنجليزي"],
  sku: ["sku", "كود المنتج"],
  barcode: ["barcode", "الباركود"],
  unit: ["unit", "الوحدة"],
  salePrice: ["sale_price", "سعر البيع"],
  costPrice: ["cost_price", "سعر التكلفة"],
  minStock: ["min_stock", "أقل كمية"],
  openingStock: ["opening_stock", "الكمية الحالية"],
} as const;
export type ImportColumn = keyof typeof columns;
type Column = ImportColumn;

/** "piece" / "PIECE" / "قطعة" → piece; empty → piece; unknown → null. */
const unitNames: Record<string, Unit> = {
  قطعة: "piece",
  علبة: "box",
  كيلو: "kg",
  لتر: "liter",
};
function readUnit(text: string): Unit | null {
  const value = text.trim().toLowerCase();
  if (value === "") return "piece";
  if ((units as readonly string[]).includes(value)) return value as Unit;
  return unitNames[value] ?? null;
}

const normalHeader = (text: string) =>
  text.replace(/^﻿/, "").trim().toLowerCase();

/**
 * Excel saves CSV as UTF-8 (often with a BOM) or, on older Arabic Windows,
 * as Windows-1256. Not valid UTF-8 → read it as Windows-1256.
 */
export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1256").decode(bytes);
  }
}

export function parseImport(
  text: string,
  decimals: number,
  existing: { skus: Set<string>; barcodes: Set<string> },
): ParsedImport {
  const clean = text.replace(/^﻿/, "");
  // The separator: whichever of , ; or tab the header line uses most
  // (Excel saves ; in some languages).
  const headerText = clean.split("\n").find((l) => l.trim()) ?? "";
  const delimiter = [",", ";", "\t"].reduce((best, d) =>
    headerText.split(d).length > headerText.split(best).length ? d : best,
  );
  const { data, errors: parseErrors } = Papa.parse<string[]>(clean, {
    delimiter,
  });
  // A quote that never closes swallows the rest of the file into one cell:
  // refuse the file rather than import half of it.
  if (parseErrors.some((e) => e.code === "MissingQuotes"))
    return { rows: [], error: "badQuotes" };

  // The file's own line numbers (what the owner sees in Excel): a cell can
  // span lines ("Two\nlines"), and blank lines still count.
  let nextLine = 1;
  const lines = data.map((cells) => {
    const line = nextLine;
    nextLine += 1 + cells.join("").split("\n").length - 1;
    return { cells, line };
  });
  const filled = lines.filter(({ cells }) => cells.some((c) => c.trim()));
  const [headerLine, ...body] = filled;
  const header = headerLine?.cells;
  if (!header || body.length === 0) return { rows: [], error: "empty" };
  if (body.length > MAX_IMPORT_ROWS) return { rows: [], error: "tooManyRows" };

  // Which position holds which column.
  const at = {} as Partial<Record<Column, number>>;
  header.forEach((name, index) => {
    const column = (Object.keys(columns) as Column[]).find((c) =>
      (columns[c] as readonly string[]).includes(normalHeader(name)),
    );
    if (column && at[column] === undefined) at[column] = index;
  });
  const hasName = at.nameAr !== undefined || at.nameEn !== undefined;
  if (!hasName || at.salePrice === undefined)
    return { rows: [], error: "missingColumns" };

  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();

  const rows = body.map(({ cells, line }): ImportRow => {
    const cell = (column: Column) => {
      const i = at[column];
      return i === undefined ? "" : (cells[i] ?? "").trim();
    };
    const errors: string[] = [];
    const rowCells = Object.fromEntries(
      (Object.keys(columns) as Column[]).map((c) => [c, cell(c)]),
    ) as Record<Column, string>;

    const saleText = cell("salePrice");
    const salePrice = saleText === "" ? null : parseMoney(saleText, decimals);
    const costPrice = parseMoney(cell("costPrice"), decimals);
    const minStock = parseQuantity(cell("minStock"));
    const unit = readUnit(cell("unit"));
    const opening = parseQuantity(cell("openingStock"));

    // The product form's own rules: names, lengths.
    const checked = productInputSchema.safeParse({
      nameAr: cell("nameAr"),
      nameEn: cell("nameEn"),
      sku: cell("sku"),
      barcode: cell("barcode"),
      categoryId: null,
      unit: unit ?? "piece",
      salePrice: salePrice ?? 0,
      costPrice: costPrice ?? 0,
      minStock: minStock ?? 0,
    });
    if (!checked.success)
      for (const issue of checked.error.issues)
        if (!errors.includes(issue.message)) errors.push(issue.message);

    if (saleText === "") errors.push("salePriceRequired");
    else if (salePrice === null) errors.push("salePriceInvalid");
    if (costPrice === null) errors.push("costPriceInvalid");
    if (minStock === null && !errors.includes("minStockInvalid"))
      errors.push("minStockInvalid");
    if (unit === null) errors.push("unitInvalid");
    if (
      opening === null ||
      opening > 999_999_999 ||
      Math.abs(opening * 1000 - Math.round(opening * 1000)) > 1e-6
    )
      errors.push("openingStockInvalid");
    else if ((unit === "piece" || unit === "box") && !Number.isInteger(opening))
      errors.push("openingStockWhole");

    // Duplicates: in the shop already, or earlier in this file (only rows
    // that will be imported count). Compared without case: "s1" = "S1".
    const sku = cell("sku").toLowerCase();
    const barcode = cell("barcode").toLowerCase();
    // Excel shows long numbers as 6.22123E+12 and saves them that way: the
    // real digits are gone. The column must be formatted as Text.
    const scientific = /^\d+(\.\d+)?e\+\d+$/;
    if (scientific.test(sku)) errors.push("skuScientific");
    else if (sku && existing.skus.has(sku)) errors.push("skuTaken");
    else if (sku && seenSkus.has(sku)) errors.push("skuInFile");
    if (scientific.test(barcode)) errors.push("barcodeScientific");
    else if (barcode && existing.barcodes.has(barcode))
      errors.push("barcodeTaken");
    else if (barcode && seenBarcodes.has(barcode)) errors.push("barcodeInFile");

    if (errors.length || !checked.success)
      return { line, errors, cells: rowCells, product: null };
    if (sku) seenSkus.add(sku);
    if (barcode) seenBarcodes.add(barcode);
    const p = checked.data;
    return {
      line,
      errors,
      cells: rowCells,
      product: {
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        sku: p.sku,
        barcode: p.barcode,
        unit: p.unit,
        salePrice: p.salePrice,
        costPrice: p.costPrice,
        minStock: p.minStock,
        openingStock: opening ?? 0,
      },
    };
  });
  return { rows };
}
