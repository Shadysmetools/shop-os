import type { SupabaseClient } from "@supabase/supabase-js";

import type { Category, CategoryRepository } from "./category-repository";

// T-INV-2: the real CategoryRepository, the only code that queries the
// categories table. Give it a client logged in as the user, so RLS applies.
export class SupabaseCategoryRepository implements CategoryRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(shopId: string): Promise<Category[]> {
    const { data, error } = await this.supabase
      .from("categories")
      .select("id, shop_id, name")
      .eq("shop_id", shopId)
      .order("name");
    if (error) throw error;
    return data.map((row) => ({
      id: row.id,
      shopId: row.shop_id,
      name: row.name,
    }));
  }
}
