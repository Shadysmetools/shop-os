import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  Product,
  ProductChanges,
  ProductError,
  ProductInput,
  ProductPage,
  ProductRepository,
  ProductResult,
  ProductSearch,
  Unit,
} from "./product-repository";

// T-INV-1: the real ProductRepository, and the ONLY code that queries the
// products table. Give it a client logged in as the user (the publishable
// key + their cookies, src/lib/supabase/server.ts), so RLS decides what
// they may see and change. Every query also filters by shop_id itself.
//
// Not allowed (for example a cashier): create throws the database's
// permission error (42501); update and archive return "notFound", because
// RLS hides the row from them.

type Row = {
  id: string;
  shop_id: string;
  name_ar: string | null;
  name_en: string | null;
  sku: string | null;
  barcode: string | null;
  category_id: string | null;
  unit: Unit;
  cost_price: number;
  sale_price: number;
  min_stock: number;
  is_active: boolean;
  created_at: string;
};

const columns =
  "id, shop_id, name_ar, name_en, sku, barcode, category_id, unit, cost_price, sale_price, min_stock, is_active, created_at";

function toProduct(row: Row): Product {
  return {
    id: row.id,
    shopId: row.shop_id,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    sku: row.sku,
    barcode: row.barcode,
    categoryId: row.category_id,
    unit: row.unit,
    costPrice: Number(row.cost_price),
    salePrice: Number(row.sale_price),
    minStock: Number(row.min_stock),
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

// camelCase fields -> database columns, only for the fields given.
function toRow(fields: ProductChanges & { isActive?: boolean }) {
  const map: Record<string, string> = {
    nameAr: "name_ar",
    nameEn: "name_en",
    sku: "sku",
    barcode: "barcode",
    categoryId: "category_id",
    unit: "unit",
    costPrice: "cost_price",
    salePrice: "sale_price",
    minStock: "min_stock",
    isActive: "is_active",
  };
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([key, value]) => Object.hasOwn(map, key) && value !== undefined)
      .map(([key, value]) => [map[key], value]),
  );
}

// Database errors we expect -> our own error. Anything else is a bug or an
// outage: throw it.
function toError(error: PostgrestError): ProductError {
  const text = `${error.message} ${error.details ?? ""}`;
  if (error.code === "23505" && text.includes("products_shop_id_sku_key"))
    return "skuTaken";
  if (error.code === "23505" && text.includes("products_shop_id_barcode_key"))
    return "barcodeTaken";
  // Foreign key (shop_id, category_id): no such category in this shop.
  if (
    error.code === "23503" &&
    text.includes("products_shop_id_category_id_fkey")
  )
    return "categoryNotFound";
  throw error;
}

// A product id is a UUID. Anything else can't be a product, and the
// database would answer with an error (22P02) instead of "no row".
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Search text -> a filter value for PostgREST's or(). The text is matched
// as plain text: \, % and _ are escaped for ILIKE, then the whole value is
// double-quoted so commas, brackets and dots can't change the filter.
// (PostgREST still treats * as "anything"; harmless, it only widens a search
// inside the user's own shop.)
function containsFilter(text: string) {
  const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  const quoted = `"${pattern.replace(/[\\"]/g, "\\$&")}"`;
  return ["name_ar", "name_en", "sku", "barcode"]
    .map((column) => `${column}.ilike.${quoted}`)
    .join(",");
}

export class SupabaseProductRepository implements ProductRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(shopId: string, options: { includeArchived?: boolean } = {}) {
    let query = this.supabase
      .from("products")
      .select(columns)
      .eq("shop_id", shopId)
      .order("created_at", { ascending: false });
    if (!options.includeArchived) query = query.eq("is_active", true);

    const { data, error } = await query;
    if (error) throw error;
    return (data as Row[]).map(toProduct);
  }

  async search(shopId: string, search: ProductSearch): Promise<ProductPage> {
    const from = (search.page - 1) * search.pageSize;
    const { data, error, count } = await this.matching(shopId, search, {
      head: false,
    })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + search.pageSize - 1);

    // Asking past the last page: PostgREST answers 416 (PGRST103) and no
    // count. Ask again for the count only, so "Page 9 of 2" can say 2.
    if (error?.code === "PGRST103") {
      const counted = await this.matching(shopId, search, { head: true });
      if (counted.error) throw counted.error;
      return { items: [], total: counted.count ?? 0 };
    }
    if (error) throw error;
    return {
      items: (data as unknown as Row[]).map(toProduct),
      total: count ?? 0,
    };
  }

  // The search's filters, shared by the page query and the count query.
  private matching(
    shopId: string,
    search: ProductSearch,
    { head }: { head: boolean },
  ) {
    let query = this.supabase
      .from("products")
      .select(head ? "id" : (columns as string), { count: "exact", head })
      .eq("shop_id", shopId)
      .eq("is_active", true);
    if (search.categoryId) query = query.eq("category_id", search.categoryId);
    const text = search.query?.trim();
    if (text) query = query.or(containsFilter(text));
    return query;
  }

  async get(shopId: string, id: string) {
    if (!uuid.test(id)) return null;
    const { data, error } = await this.supabase
      .from("products")
      .select(columns)
      .eq("shop_id", shopId)
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? toProduct(data as Row) : null;
  }

  async create(shopId: string, input: ProductInput): Promise<ProductResult> {
    const { data, error } = await this.supabase
      .from("products")
      .insert({ shop_id: shopId, ...toRow(input) })
      .select(columns)
      .single();
    if (error) return { ok: false, error: toError(error) };
    return { ok: true, product: toProduct(data as Row) };
  }

  update(shopId: string, id: string, changes: ProductChanges) {
    return this.change(shopId, id, toRow(changes));
  }

  archive(shopId: string, id: string) {
    return this.change(shopId, id, toRow({ isActive: false }));
  }

  private async change(
    shopId: string,
    id: string,
    row: Record<string, unknown>,
  ): Promise<ProductResult> {
    if (!uuid.test(id)) return { ok: false, error: "notFound" };
    const { data, error } = await this.supabase
      .from("products")
      .update(row)
      .eq("shop_id", shopId)
      .eq("id", id)
      .select(columns)
      .maybeSingle();
    if (error) return { ok: false, error: toError(error) };
    // No row: it doesn't exist in this shop, or RLS hid it from this user.
    if (!data) return { ok: false, error: "notFound" };
    return { ok: true, product: toProduct(data as Row) };
  }
}
