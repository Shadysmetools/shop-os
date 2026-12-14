"use server";

import { revalidatePath } from "next/cache";

import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals } from "@/lib/pricing";
import {
  decodeCsv,
  parseImport,
  type ImportRow,
  type ParsedImport,
} from "@/lib/products/import/parse-import";
import { formIsForAnotherShop } from "@/lib/shop/active-shop";
import { createClient } from "@/lib/supabase/server";

// T-INV-5: import products from a CSV. Step 1 previews (nothing is saved);
// step 2 sends the SAME file again and imports its good rows. Step 2 reads
// and checks the file again rather than trusting step 1: the shop may have
// changed in between, and the browser could send anything.
// Errors are keys under Products.import.errors (whole file) or
// Products.errors (a row).

const MAX_IMPORT_BYTES = 1024 * 1024; // 1 MB (and at most 5,000 rows)
const PREVIEW_ROWS = 20;

export type ImportState = {
  formError?: string;
  preview?: {
    fileName: string;
    total: number;
    ready: number;
    rows: ImportRow[]; // the first 20, good or not
    problems: { line: number; errors: string[] }[]; // every row with errors
  };
  imported?: number;
  skipped?: number;
};

type Read =
  | { formError: string }
  | {
      parsed: ParsedImport;
      fileName: string;
      shopId: string;
      supabase: Awaited<ReturnType<typeof createClient>>;
    };

async function readFile(formData: FormData): Promise<Read> {
  await requireUser();
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { formError: "generic" };
  if (!membership || !can(membership.role, "products.manage"))
    return { formError: "notAllowed" };
  if (formIsForAnotherShop(formData, membership.shop.id))
    return { formError: "shopChanged" };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { formError: "fileMissing" };
  if (file.size > MAX_IMPORT_BYTES) return { formError: "fileTooBig" };

  const shopId = membership.shop.id;
  const supabase = await createClient();
  const existing = await existingCodes(supabase, shopId);
  // Without them a taken SKU would look free: better no preview.
  if (!existing) return { formError: "generic" };
  const parsed = parseImport(
    decodeCsv(new Uint8Array(await file.arrayBuffer())),
    moneyDecimals(membership.shop.currency),
    existing,
  );
  if (parsed.error) return { formError: parsed.error };
  return { parsed, fileName: file.name, shopId, supabase };
}

// The shop's SKUs and barcodes (archived products too: they still hold
// them), lowercase. The API answers 1,000 rows at a time; a fixed order
// so no page skips or repeats a row. null if any page can't be read.
async function existingCodes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  shopId: string,
) {
  const skus = new Set<string>();
  const barcodes = new Set<string>();
  for (let start = 0; ; start += 1000) {
    const { data, error } = await supabase
      .from("products")
      .select("sku, barcode")
      .eq("shop_id", shopId)
      .order("id")
      .range(start, start + 999);
    if (error) return null;
    const rows = (data ?? []) as {
      sku: string | null;
      barcode: string | null;
    }[];
    for (const row of rows) {
      if (row.sku) skus.add(row.sku.toLowerCase());
      if (row.barcode) barcodes.add(row.barcode.toLowerCase());
    }
    if (rows.length < 1000) break;
  }
  return { skus, barcodes };
}

export async function previewImportAction(
  _prev: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const read = await readFile(formData);
  if ("formError" in read) return { formError: read.formError };
  const { rows } = read.parsed;
  return {
    preview: {
      fileName: read.fileName,
      total: rows.length,
      ready: rows.filter((r) => r.product).length,
      rows: rows.slice(0, PREVIEW_ROWS),
      problems: rows
        .filter((r) => r.errors.length)
        .map(({ line, errors }) => ({ line, errors })),
    },
  };
}

export async function importProductsAction(
  _prev: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const read = await readFile(formData);
  if ("formError" in read) return { formError: read.formError };
  const good = read.parsed.rows.flatMap((r) => (r.product ? [r.product] : []));
  if (good.length === 0) return { formError: "nothingToImport" };

  // One call, one transaction: all good rows or none.
  const { data, error } = await read.supabase.rpc("import_products", {
    p_shop_id: read.shopId,
    p_rows: good.map((p) => ({
      name_ar: p.nameAr,
      name_en: p.nameEn,
      sku: p.sku,
      barcode: p.barcode,
      unit: p.unit,
      sale_price: p.salePrice,
      cost_price: p.costPrice,
      min_stock: p.minStock,
      opening_stock: p.openingStock,
    })),
  });
  if (error) {
    // 23505: a SKU or barcode was taken since the preview.
    if (error.code === "23505") return { formError: "changedSincePreview" };
    if (error.code === "42501") return { formError: "notAllowed" };
    console.error("import_products failed", error.code);
    return { formError: "generic" };
  }
  revalidatePath("/app/products");
  revalidatePath("/app");
  return {
    imported: data as number,
    skipped: read.parsed.rows.length - good.length,
  };
}
