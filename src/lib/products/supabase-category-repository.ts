import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  Category,
  CategoryRepository,
  CategoryResult,
} from "./category-repository";

// T-INV-2: the real CategoryRepository, the only code that queries the
// categories table. Give it a client logged in as the user, so RLS applies
// (everyone in the shop reads; owner and manager add).

type Row = { id: string; shop_id: string; name: string };

const toCategory = (row: Row): Category => ({
  id: row.id,
  shopId: row.shop_id,
  name: row.name,
});

export class SupabaseCategoryRepository implements CategoryRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async list(shopId: string): Promise<Category[]> {
    const { data, error } = await this.supabase
      .from("categories")
      .select("id, shop_id, name")
      .eq("shop_id", shopId)
      .order("name");
    if (error) throw error;
    return (data as Row[]).map(toCategory);
  }

  async create(shopId: string, name: string): Promise<CategoryResult> {
    const { data, error } = await this.supabase
      .from("categories")
      .insert({ shop_id: shopId, name })
      .select("id, shop_id, name")
      .single();
    // The unique (shop_id, lower(name)) index: this shop already has that
    // name, in any letter case (T-INV-9).
    if (
      error?.code === "23505" &&
      `${error.message} ${error.details ?? ""}`.includes(
        "categories_shop_id_lower_name_key",
      )
    )
      return { ok: false, error: "nameTaken" };
    // Anything else (for example a cashier: 42501) is not expected here.
    if (error) throw error;
    return { ok: true, category: toCategory(data as Row) };
  }
}
