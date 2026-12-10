import type {
  Category,
  CategoryRepository,
  CategoryResult,
} from "./category-repository";

// T-INV-2: an in-memory CategoryRepository for unit tests. Same rules as
// the database: names unique per shop (exact match, like the unique index).
export class FakeCategoryRepository implements CategoryRepository {
  constructor(private readonly categories: Category[] = []) {}

  async list(shopId: string) {
    return this.categories
      .filter((c) => c.shopId === shopId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ ...c }));
  }

  async create(shopId: string, name: string): Promise<CategoryResult> {
    // Like the database's unique (shop_id, lower(name)) (T-INV-9).
    const taken = this.categories.some(
      (c) => c.shopId === shopId && c.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) return { ok: false, error: "nameTaken" };
    const category = { id: crypto.randomUUID(), shopId, name };
    this.categories.push(category);
    return { ok: true, category: { ...category } };
  }
}
