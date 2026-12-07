import { fieldErrors } from "@/lib/validation/auth";
import { productInputSchema } from "@/lib/validation/products";

import type {
  Product,
  ProductError,
  ProductRepository,
  ProductResult,
} from "./product-repository";

// T-INV-1: what the screens (T-INV-2) will call. It checks the input, then
// saves through the repository it is given: the Supabase one in the app,
// the in-memory fake in unit tests (dependency injection). Errors come back
// per field, as keys under Products.errors.
//
// Who may call it is checked before (can(role, "products.manage")) and again
// by the database (RLS).

export type ProductServiceResult =
  | { ok: true; product: Product }
  | { ok: false; errors: Record<string, string> };

// Which form field each repository error belongs to.
const fieldOf: Record<ProductError, string> = {
  skuTaken: "sku",
  barcodeTaken: "barcode",
  categoryNotFound: "categoryId",
  notFound: "form",
};

function toServiceResult(result: ProductResult): ProductServiceResult {
  return result.ok
    ? result
    : { ok: false, errors: { [fieldOf[result.error]]: result.error } };
}

export class ProductService {
  constructor(private readonly repo: ProductRepository) {}

  list(shopId: string, options?: { includeArchived?: boolean }) {
    return this.repo.list(shopId, options);
  }

  get(shopId: string, id: string) {
    return this.repo.get(shopId, id);
  }

  async add(shopId: string, raw: unknown): Promise<ProductServiceResult> {
    const parsed = productInputSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, errors: fieldErrors(parsed) };
    return toServiceResult(await this.repo.create(shopId, parsed.data));
  }

  /** Changes only the fields given; the result must still be a valid product. */
  async edit(
    shopId: string,
    id: string,
    raw: Record<string, unknown>,
  ): Promise<ProductServiceResult> {
    const current = await this.repo.get(shopId, id);
    if (!current) return { ok: false, errors: { form: "notFound" } };

    // A field left out (undefined) keeps its value. Without this, zod's
    // defaults would turn a missing price into 0.
    const given = Object.fromEntries(
      Object.entries(raw).filter(([, value]) => value !== undefined),
    );
    const parsed = productInputSchema.safeParse({ ...current, ...given });
    if (!parsed.success) return { ok: false, errors: fieldErrors(parsed) };
    return toServiceResult(await this.repo.update(shopId, id, parsed.data));
  }

  async archive(shopId: string, id: string): Promise<ProductServiceResult> {
    return toServiceResult(await this.repo.archive(shopId, id));
  }
}
