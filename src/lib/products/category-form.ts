import { fieldErrors } from "@/lib/validation/auth";
import { categoryNameSchema } from "@/lib/validation/products";

import type { Category, CategoryRepository } from "./category-repository";

// T-INV-2: the "Add category" form → CategoryRepository. Kept out of the
// Server Action file so it can be tested with the in-memory fake.

export type AddCategoryResult =
  | { ok: true; category: Category }
  | { ok: false; errors: Record<string, string> };

export async function addCategory(
  repo: CategoryRepository,
  shopId: string,
  formData: FormData,
): Promise<AddCategoryResult> {
  const parsed = categoryNameSchema.safeParse({
    name: String(formData.get("name") ?? ""),
  });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed) };

  const result = await repo.create(shopId, parsed.data.name);
  return result.ok
    ? result
    : { ok: false, errors: { name: "categoryNameTaken" } };
}
