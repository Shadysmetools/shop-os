// T-INV-2: categories group products (chargers, cases, cables). Like
// products (ADR 0004), the app talks to them only through this interface:
//   - supabase-category-repository.ts: the real one (RLS applies)
//   - fake-category-repository.ts: in memory, for unit tests
// Both must pass category-repository.contract.ts.

export type Category = { id: string; shopId: string; name: string };

/** Expected problems, returned (not thrown) so callers must handle them. */
export type CategoryError = "nameTaken"; // this shop already has that name

export type CategoryResult =
  { ok: true; category: Category } | { ok: false; error: CategoryError };

export interface CategoryRepository {
  /** The shop's categories, A to Z. */
  list(shopId: string): Promise<Category[]>;
  /** Add a category. The name must already be checked (trimmed, 1-100). */
  create(shopId: string, name: string): Promise<CategoryResult>;
}
