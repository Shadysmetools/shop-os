import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { containsPattern, normalizeSearch } from "./normalize-search";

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
  default_supplier_id: string | null;
  // The cost table row: null for a cashier (RLS hides it). PostgREST may
  // answer an object or a one-item list, so both are handled.
  product_costs: { cost_price: number }[] | { cost_price: number } | null;
  sale_price: number;
  min_stock: number;
  is_active: boolean;
  created_at: string;
};

const columns =
  "id, shop_id, name_ar, name_en, sku, barcode, category_id, unit, default_supplier_id, sale_price, min_stock, is_active, created_at, product_costs(cost_price)";

function costOf(row: Row): number | null {
  const cost = Array.isArray(row.product_costs)
    ? row.product_costs[0]
    : row.product_costs;
  return cost ? Number(cost.cost_price) : null;
}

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
    defaultSupplierId: row.default_supplier_id,
    costPrice: costOf(row),
    salePrice: Number(row.sale_price),
    minStock: Number(row.min_stock),
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

// camelCase fields -> products columns, only for the fields given. The cost
// is not one of them: it goes to product_costs (see saveCost).
function toRow(fields: ProductChanges & { isActive?: boolean }) {
  const map: Record<string, string> = {
    nameAr: "name_ar",
    nameEn: "name_en",
    sku: "sku",
    barcode: "barcode",
    categoryId: "category_id",
    defaultSupplierId: "default_supplier_id",
    unit: "unit",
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
  // T-PUR-1: not a supplier of this shop (the foreign key), or a customer
  // or an archived one (the trigger).
  if (
    error.message === "supplier_not_found" ||
    (error.code === "23503" &&
      text.includes("products_shop_id_default_supplier_id_fkey"))
  )
    return "supplierNotFound";
  // The opening quantity, refused by adjust_stock inside create_product.
  if (
    error.message === "stock_qty_invalid" ||
    error.message === "stock_below_zero"
  )
    return "openingInvalid";
  if (error.message === "stock_whole_units_only") return "openingWholeUnits";
  throw error;
}

// A product id is a UUID. Anything else can't be a product, and the
// database would answer with an error (22P02) instead of "no row".
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    // search_text (T-INV-9): names, SKU and barcode, normalised by the
    // database the same way as normalizeSearch, so "ايفون" finds "أيفون".
    // (PostgREST treats * as "anything"; harmless, it only widens a search
    // inside the user's own shop.)
    if (text)
      query = query.ilike(
        "search_text",
        containsPattern(normalizeSearch(text)),
      );
    return query;
  }

  async findByBarcode(shopId: string, barcode: string) {
    const { data, error } = await this.supabase
      .from("products")
      .select(columns)
      .eq("shop_id", shopId)
      .eq("barcode", barcode)
      .maybeSingle();
    if (error) throw error;
    return data ? toProduct(data as Row) : null;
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

  // T-UX-4: one database call (create_product): the product, its cost and
  // the opening stock line together, or nothing.
  async create(
    shopId: string,
    input: ProductInput,
    openingStock = 0,
  ): Promise<ProductResult> {
    const { data, error } = await this.supabase.rpc("create_product", {
      p_shop_id: shopId,
      p_product: toRow(input),
      p_cost: input.costPrice,
      p_opening: openingStock,
    });
    if (error) return { ok: false, error: toError(error) };
    const product = await this.get(shopId, data as string);
    return product ? { ok: true, product } : { ok: false, error: "notFound" };
  }

  update(shopId: string, id: string, changes: ProductChanges) {
    return this.change(shopId, id, toRow(changes), changes.costPrice);
  }

  archive(shopId: string, id: string) {
    return this.change(shopId, id, toRow({ isActive: false }));
  }

  private async change(
    shopId: string,
    id: string,
    row: Record<string, unknown>,
    costPrice?: number,
  ): Promise<ProductResult> {
    if (!uuid.test(id)) return { ok: false, error: "notFound" };
    // Nothing to change in products (only the cost, or nothing): just check
    // the product exists for this user.
    if (Object.keys(row).length === 0)
      return this.saveCost(shopId, id, costPrice);
    const { data, error } = await this.supabase
      .from("products")
      .update(row)
      .eq("shop_id", shopId)
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) return { ok: false, error: toError(error) };
    // No row: it doesn't exist in this shop, or RLS hid it from this user.
    if (!data) return { ok: false, error: "notFound" };
    return this.saveCost(shopId, id, costPrice);
  }

  // Writes the cost (owner/manager only, RLS) when one is given, then
  // returns the product as the caller may see it.
  private async saveCost(
    shopId: string,
    id: string,
    costPrice?: number,
  ): Promise<ProductResult> {
    if (costPrice !== undefined) {
      const { data, error } = await this.supabase
        .from("product_costs")
        .update({ cost_price: costPrice })
        .eq("shop_id", shopId)
        .eq("product_id", id)
        .select("product_id")
        .maybeSingle();
      if (error) throw error;
      if (!data) return { ok: false, error: "notFound" };
    }
    const product = await this.get(shopId, id);
    return product ? { ok: true, product } : { ok: false, error: "notFound" };
  }
}
