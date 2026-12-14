import { beforeEach, describe, expect, it, vi } from "vitest";

// T-INV-5: preview a CSV, then import its good rows. Supabase and Next are
// replaced; the CSV rules themselves are tested in parse-import.test.ts.
const membership = vi.hoisted(() => ({
  current: null as null | {
    role: string;
    shop: { id: string; currency: string };
  },
}));
const existing = vi.hoisted(() => ({
  rows: [] as { sku: string | null; barcode: string | null }[],
}));
const rpc = vi.hoisted(() => vi.fn());
const paging = vi.hoisted(() => ({
  orderedBy: [] as string[],
  error: null as null | { code: string },
}));
const from = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
  getMyMembership: async () => membership.current,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from, rpc }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { previewImportAction, importProductsAction } =
  await import("./import-actions");

const header = "name_ar,name_en,sku,sale_price,opening_stock";
const csv = (...lines: string[]) => [header, ...lines].join("\n");
const form = (text: string | null, shopId = "shop-a") => {
  const data = new FormData();
  data.set("shopId", shopId);
  if (text !== null)
    data.set(
      "file",
      new File([new TextEncoder().encode(text)], "products.csv", {
        type: "text/csv",
      }),
    );
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  membership.current = {
    role: "owner",
    shop: { id: "shop-a", currency: "EGP" },
  };
  existing.rows = [{ sku: "OLD", barcode: null }];
  // products: select → eq → range: the shop's SKUs and barcodes.
  from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: () => query,
      order: (column: string) => {
        paging.orderedBy.push(column);
        return query;
      },
      range: async () =>
        paging.error
          ? { data: null, error: paging.error }
          : { data: existing.rows, error: null },
    };
    return query;
  });
  rpc.mockResolvedValue({ data: 1, error: null });
  paging.orderedBy = [];
  paging.error = null;
});

describe("the shop's existing SKUs (review fix)", () => {
  it("read page by page in a fixed order", async () => {
    await previewImportAction({}, form(csv("A,,,1,")));
    expect(paging.orderedBy).toEqual(["id"]);
  });

  it("can't be read: no preview (it could miss a taken SKU)", async () => {
    paging.error = { code: "500" };
    expect(await previewImportAction({}, form(csv("A,,,1,")))).toEqual({
      formError: "generic",
    });
  });
});

describe("import refused by the database", () => {
  it("not allowed (42501): says so", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    expect(await importProductsAction({}, form(csv("A,,,1,")))).toEqual({
      formError: "notAllowed",
    });
  });
});

describe("previewImportAction", () => {
  it("shows the first 20 rows, the counts, and every problem row", async () => {
    const lines = Array.from({ length: 25 }, (_, i) => `شاي ${i},,,10,`);
    lines[2] = ",,,10,"; // no name
    lines[22] = "قهوة,,old,10,"; // SKU the shop has
    const state = await previewImportAction({}, form(csv(...lines)));
    expect(state.formError).toBeUndefined();
    expect(state.preview).toMatchObject({
      fileName: "products.csv",
      total: 25,
      ready: 23,
      problems: [
        { line: 4, errors: ["nameRequired"] },
        { line: 24, errors: ["skuTaken"] },
      ],
    });
    expect(state.preview?.rows).toHaveLength(20);
    expect(state.preview?.rows[0]).toMatchObject({
      line: 2,
      cells: { nameAr: "شاي 0", salePrice: "10" },
      errors: [],
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["no file", form(null), "fileMissing"],
    ["a file over 1 MB", form("x".repeat(1024 * 1024 + 1)), "fileTooBig"],
    ["no name or price column", form("sku\nA"), "missingColumns"],
    ["only a header", form(header), "empty"],
  ])("%s: says so", async (_, data, formError) => {
    expect(await previewImportAction({}, data)).toEqual({ formError });
  });

  it("a cashier, or a page opened for another shop: refused", async () => {
    expect(
      await previewImportAction({}, form(csv("A,,,1,"), "shop-b")),
    ).toEqual({ formError: "shopChanged" });
    membership.current = {
      role: "cashier",
      shop: { id: "shop-a", currency: "EGP" },
    };
    expect(await previewImportAction({}, form(csv("A,,,1,")))).toEqual({
      formError: "notAllowed",
    });
  });
});

describe("importProductsAction", () => {
  it("imports only the good rows, in one call, and says how many were skipped", async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    const state = await importProductsAction(
      {},
      form(csv("شاي,Tea,T1,12.50,5", ",,,1,", "بن,,,30,")),
    );
    expect(state).toEqual({ imported: 2, skipped: 1 });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("import_products", {
      p_shop_id: "shop-a",
      p_rows: [
        expect.objectContaining({
          name_ar: "شاي",
          name_en: "Tea",
          sku: "T1",
          unit: "piece",
          sale_price: 1250,
          cost_price: 0,
          min_stock: 0,
          opening_stock: 5,
        }),
        expect.objectContaining({ name_ar: "بن", sale_price: 3000 }),
      ],
    });
  });

  it("a SKU taken since the preview: nothing imported, preview again", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23505" } });
    expect(await importProductsAction({}, form(csv("A,,,1,")))).toEqual({
      formError: "changedSincePreview",
    });
  });

  it("no good rows: nothing to import", async () => {
    expect(await importProductsAction({}, form(csv(",,,1,")))).toEqual({
      formError: "nothingToImport",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});
