import { createClient } from "@/lib/supabase/server";

// The bucket is private: a signed link that works for 10 minutes.
export async function signedLogoUrl(
  path: string | null | undefined,
): Promise<string | null> {
  if (!path) return null;
  const supabase = await createClient();
  const { data } = await supabase.storage
    .from("shop-logos")
    .createSignedUrl(path, 600);
  return data?.signedUrl ?? null;
}
