import type { SupabaseClient } from "@supabase/supabase-js";

// The shop's time zone (T-REP-1, shops.timezone), read on its own and not
// with the membership: every page loads the membership, and during a release
// the app can run a minute before the database has this column. Then only
// the pages with reports fail (the report functions aren't there either).
export async function shopTimezone(
  supabase: SupabaseClient,
  shopId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("shops")
    .select("timezone")
    .eq("id", shopId)
    .single();
  if (error) throw error;
  return data.timezone as string;
}
