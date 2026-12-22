// T-INV-1: the ProductRepository (Repository pattern, ADR 0004).
//
// The rest of the app talks to products ONLY through this interface, never
// to Supabase directly. Two implementations:
//   - supabase-product-repository.ts: the real one (RLS applies)
//   - fake-product-repository.ts: in memory, for unit tests
// Both must pass the same tests (product-repository.contract.ts).

export const units = ["piece", "box", "kg", "liter"] as const;
export type Unit = (typeof units)[number];

export type Product = {
  id: string;
  shopId: string;
  nameAr: string | null;
  nameEn: string | null;
  sku: string | null;
  barcode: string | null;
  categoryId: string | null;
  unit: Unit;
  defaultSupplierId: string | null; // a contact who sells it to us (T-PUR-1)
  // piastres: 12.50 EGP = 1250. null = you may not see it (a cashier):
  // the cost lives in its own table, owner and manager only (T-INV-8).
  costPrice: number | null;
  salePrice: number; // piastres
  minStock: number; // can be decimal (2.5 kg)
  isActive: boolean; // false = archived
  createdAt: string;
};

/** What you fill in to add a product. */
export type ProductInput = {
  nameAr: string | null;
  nameEn: string | null;
  sku: string | null;
  barcode: string | null;
  categoryId: string | null;
  defaultSupplierId?: string | null; // missing = none
  unit: Unit;
  costPrice: number;
  salePrice: number;
  minStock: number;
};

/** What you can change later: any part of the input. */
export type ProductChanges = Partial<ProductInput>;

/** Expected problems, returned (not thrown) so callers must handle them. */
export type ProductError =
  | "skuTaken" // another product in this shop has this SKU
  | "barcodeTaken" // another product in this shop has this barcode
  | "categoryNotFound" // no such category in this shop
  | "supplierNotFound" // not a supplier of this shop, or archived (T-PUR-1)
  | "notFound" // no such product in this shop (or not allowed to change it)
  // T-UX-4, the opening quantity of a new product (then nothing is saved):
  | "openingInvalid" // negative, or more than 3 decimals
  | "openingWholeUnits"; // a piece or a box can't be 2.5

/** What the products list asks for (T-INV-2). Pages start at 1. */
export type ProductSearch = {
  query?: string; // part of the name (AR or EN), SKU or barcode
  categoryId?: string | null;
  page: number;
  pageSize: number;
};

/** One page of results, and how many match in total (for "next page"). */
export type ProductPage = { items: Product[]; total: number };

export type ProductResult =
  { ok: true; product: Product } | { ok: false; error: ProductError };

export interface ProductRepository {
  /** Products of the shop. Archived ones only if asked. */
  list(
    shopId: string,
    options?: { includeArchived?: boolean },
  ): Promise<Product[]>;
  /** Active products that match, newest first, one page at a time. */
  search(shopId: string, search: ProductSearch): Promise<ProductPage>;
  /**
   * The shop's product with exactly this barcode (archived too), or null.
   * T-INV-7: a scan opens it. Uses the (shop_id, barcode) unique index.
   */
  findByBarcode(shopId: string, barcode: string): Promise<Product | null>;
  /** One product of the shop (archived too), or null. */
  get(shopId: string, id: string): Promise<Product | null>;
  /**
   * A new product. T-UX-4: openingStock > 0 also adds its "opening" stock
   * line, in the same transaction: if that is refused, nothing is saved.
   */
  create(
    shopId: string,
    input: ProductInput,
    openingStock?: number,
  ): Promise<ProductResult>;
  update(
    shopId: string,
    id: string,
    changes: ProductChanges,
  ): Promise<ProductResult>;
  /** Hide from lists; never deleted (old invoices point to it). */
  archive(shopId: string, id: string): Promise<ProductResult>;
}
