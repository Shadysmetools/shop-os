import { fieldErrors } from "@/lib/validation/auth";
import {
  PRODUCT_PAGE_SIZE,
  productInputSchema,
  productSearchSchema,
} from "@/lib/validation/products";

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
  supplierNotFound: "defaultSupplierId",
  notFound: "form",
  openingInvalid: "openingStock",
  openingWholeUnits: "openingStock",
};

function toServiceResult(result: ProductResult): ProductServiceResult {
  return result.ok
    ? result
    : { ok: false, errors: { [fieldOf[result.error]]: result.error } };
}

/**
 * T-INV-7: is this search text a barcode nobody has yet? Only digits, 4 to
 * 50 of them (50 = the barcode field's limit). Then the list offers
 * "Create product with this barcode"; typing a name never does.
 */
export function looksLikeBarcode(text: string): boolean {
  return /^[0-9]{4,50}$/.test(text.trim());
}

export class ProductService {
  constructor(private readonly repo: ProductRepository) {}

  list(shopId: string, options?: { includeArchived?: boolean }) {
    return this.repo.list(shopId, options);
  }

  get(shopId: string, id: string) {
    return this.repo.get(shopId, id);
  }

  /**
   * T-INV-7: the product a scan points to, or null. Scanners add a space or
   * Enter at the end, so the text is trimmed. Reused by the quick sale
   * screen (SAL-3). Archived products are found too (they still own their
   * barcode): a sale must check `isActive` and refuse an archived one.
   */
  async findByBarcode(shopId: string, text: string) {
    const barcode = text.trim();
    return barcode ? this.repo.findByBarcode(shopId, barcode) : null;
  }

  /**
   * One page of the products list (T-INV-2), from the page's URL params
   * (?q=&category=&page=). Bad values fall back to "no filter" / page 1.
   * Returns what it understood, so the page can show it back.
   */
  async search(shopId: string, params: Record<string, unknown>) {
    const { q, category, page } = productSearchSchema.parse(params);
    const result = await this.repo.search(shopId, {
      query: q,
      categoryId: category,
      page,
      pageSize: PRODUCT_PAGE_SIZE,
    });
    return {
      ...result,
      query: q,
      categoryId: category,
      page,
      pageSize: PRODUCT_PAGE_SIZE,
    };
  }

  /** T-UX-4: openingStock > 0 is saved with the product, in one step. */
  async add(
    shopId: string,
    raw: unknown,
    openingStock = 0,
  ): Promise<ProductServiceResult> {
    const parsed = productInputSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, errors: fieldErrors(parsed) };
    return toServiceResult(
      await this.repo.create(shopId, parsed.data, openingStock),
    );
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
