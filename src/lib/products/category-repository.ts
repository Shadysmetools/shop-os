// T-INV-2: categories group products (chargers, cases, cables). Like
// products (ADR 0004), the app talks to them only through this interface:
//   - supabase-category-repository.ts: the real one (RLS applies)
//   - fake-category-repository.ts: in memory, for unit tests
// Both must pass category-repository.contract.ts.

export type Category = { id: string; shopId: string; name: string };

export interface CategoryRepository {
  /** The shop's categories, A to Z. */
  list(shopId: string): Promise<Category[]>;
}
