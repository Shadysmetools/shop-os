import type {
  Product,
  ProductPage,
  ProductChanges,
  ProductInput,
  ProductRepository,
  ProductResult,
  ProductSearch,
} from "./product-repository";
import { normalizeSearch } from "./normalize-search";

// T-INV-1: an in-memory ProductRepository for unit tests. Same rules as the
// database (product-repository.contract.ts checks it): SKU and barcode
// unique per shop, category from the same shop, archive instead of delete,
// one shop never sees another's products, newest first.
//
// It does NOT re-check field values (trimmed codes, prices >= 0...): it
// trusts its caller, ProductService, which checks them with zod first. The
// real database checks them again (migration create_products).

type CategoryRef = { shopId: string; id: string };

// Copies, so a caller changing a returned product can't change the store
// (the database also hands out copies).
const copy = (product: Product): Product => structuredClone(product);

// Fields left out (undefined) keep their old value, like the database.
const given = <T extends object>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;

export class FakeProductRepository implements ProductRepository {
  // Newest first, like the database's list order.
  private products: Product[] = [];
  private opening = new Map<string, number>(); // product id -> opening stock
  private categories: CategoryRef[];

  constructor(options: { categories?: CategoryRef[] } = {}) {
    this.categories = options.categories ?? [];
  }

  async list(shopId: string, options: { includeArchived?: boolean } = {}) {
    return this.products
      .filter(
        (p) => p.shopId === shopId && (options.includeArchived || p.isActive),
      )
      .map(copy);
  }

  async search(shopId: string, search: ProductSearch): Promise<ProductPage> {
    // Like the database's search_text column (T-INV-9): names, SKU and
    // barcode joined by spaces, normalised, then "contains".
    const query = normalizeSearch(search.query?.trim() ?? "");
    const matches = this.products.filter(
      (p) =>
        p.shopId === shopId &&
        p.isActive &&
        (!search.categoryId || p.categoryId === search.categoryId) &&
        normalizeSearch(
          [p.nameAr, p.nameEn, p.sku, p.barcode]
            .map((field) => field ?? "")
            .join(" "),
        ).includes(query),
    );
    const start = (search.page - 1) * search.pageSize;
    return {
      items: matches.slice(start, start + search.pageSize).map(copy),
      total: matches.length,
    };
  }

  async findByBarcode(shopId: string, barcode: string) {
    const product = this.products.find(
      (p) => p.shopId === shopId && p.barcode === barcode,
    );
    return product ? copy(product) : null;
  }

  async get(shopId: string, id: string) {
    const product = this.find(shopId, id);
    return product ? copy(product) : null;
  }

  async create(
    shopId: string,
    input: ProductInput,
    openingStock = 0,
  ): Promise<ProductResult> {
    const problem = this.check(shopId, input);
    if (problem) return { ok: false, error: problem };
    // The same rules as the database's adjust_stock (T-UX-4).
    if (
      !Number.isFinite(openingStock) ||
      openingStock < 0 ||
      // Same tolerance as zod: 1.005 * 1000 is 1004.9999999999999 in JS.
      Math.abs(openingStock * 1000 - Math.round(openingStock * 1000)) > 1e-6
    )
      return { ok: false, error: "openingInvalid" };
    if (
      (input.unit === "piece" || input.unit === "box") &&
      !Number.isInteger(openingStock)
    )
      return { ok: false, error: "openingWholeUnits" };

    const product: Product = {
      ...input,
      defaultSupplierId: input.defaultSupplierId ?? null,
      id: crypto.randomUUID(),
      shopId,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.products.unshift(product);
    if (openingStock > 0) this.opening.set(product.id, openingStock);
    return { ok: true, product: copy(product) };
  }

  /** Test helper: the opening quantity a product was created with. */
  openingStockOf(productId: string) {
    return this.opening.get(productId) ?? 0;
  }

  async update(
    shopId: string,
    id: string,
    changes: ProductChanges,
  ): Promise<ProductResult> {
    return this.change(shopId, id, given(changes));
  }

  async archive(shopId: string, id: string): Promise<ProductResult> {
    return this.change(shopId, id, { isActive: false });
  }

  private find(shopId: string, id: string) {
    return this.products.find((p) => p.shopId === shopId && p.id === id);
  }

  private async change(
    shopId: string,
    id: string,
    changes: ProductChanges & { isActive?: boolean },
  ): Promise<ProductResult> {
    const product = this.find(shopId, id);
    if (!product) return { ok: false, error: "notFound" };

    const problem = this.check(shopId, changes, id);
    if (problem) return { ok: false, error: problem };

    Object.assign(product, changes);
    return { ok: true, product: copy(product) };
  }

  // The database's unique and foreign-key rules, for the fields being saved.
  private check(shopId: string, fields: ProductChanges, ownId?: string) {
    const others = this.products.filter(
      (p) => p.shopId === shopId && p.id !== ownId,
    );
    if (fields.sku && others.some((p) => p.sku === fields.sku))
      return "skuTaken" as const;
    if (fields.barcode && others.some((p) => p.barcode === fields.barcode))
      return "barcodeTaken" as const;
    if (
      fields.categoryId &&
      !this.categories.some(
        (c) => c.shopId === shopId && c.id === fields.categoryId,
      )
    )
      return "categoryNotFound" as const;
    return null;
  }
}
