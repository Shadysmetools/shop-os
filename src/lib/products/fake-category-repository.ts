import type { Category, CategoryRepository } from "./category-repository";

// T-INV-2: an in-memory CategoryRepository for unit tests.
export class FakeCategoryRepository implements CategoryRepository {
  constructor(private readonly categories: Category[] = []) {}

  async list(shopId: string) {
    return this.categories
      .filter((c) => c.shopId === shopId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ ...c }));
  }
}
