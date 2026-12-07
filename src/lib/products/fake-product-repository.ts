import type {
  Product,
  ProductChanges,
  ProductInput,
  ProductRepository,
  ProductResult,
} from "./product-repository";

// T-INV-1: an in-memory ProductRepository for unit tests. Same rules as the
// database (product-repository.contract.ts checks it): SKU and barcode
// unique per shop, category from the same shop, archive instead of delete,
// one shop never sees another's products.

type CategoryRef = { shopId: string; id: string };

export class FakeProductRepository implements ProductRepository {
  private products: Product[] = [];
  private categories: CategoryRef[];

  constructor(options: { categories?: CategoryRef[] } = {}) {
    this.categories = options.categories ?? [];
  }

  async list(shopId: string, options: { includeArchived?: boolean } = {}) {
    return this.products.filter(
      (p) => p.shopId === shopId && (options.includeArchived || p.isActive),
    );
  }

  async get(shopId: string, id: string) {
    return (
      this.products.find((p) => p.shopId === shopId && p.id === id) ?? null
    );
  }

  async create(shopId: string, input: ProductInput): Promise<ProductResult> {
    const problem = this.check(shopId, input);
    if (problem) return { ok: false, error: problem };

    const product: Product = {
      ...input,
      id: crypto.randomUUID(),
      shopId,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.products.push(product);
    return { ok: true, product };
  }

  async update(
    shopId: string,
    id: string,
    changes: ProductChanges,
  ): Promise<ProductResult> {
    return this.change(shopId, id, changes);
  }

  async archive(shopId: string, id: string): Promise<ProductResult> {
    return this.change(shopId, id, { isActive: false });
  }

  private async change(
    shopId: string,
    id: string,
    changes: ProductChanges & { isActive?: boolean },
  ): Promise<ProductResult> {
    const index = this.products.findIndex(
      (p) => p.shopId === shopId && p.id === id,
    );
    if (index === -1) return { ok: false, error: "notFound" };

    const problem = this.check(shopId, changes, id);
    if (problem) return { ok: false, error: problem };

    const product = { ...this.products[index], ...changes };
    this.products[index] = product;
    return { ok: true, product };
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
