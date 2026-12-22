import type { SupabaseClient } from "@supabase/supabase-js";

import type { Contact } from "@/lib/contacts/contact-repository";

export type SupplierChoice = { id: string; name: string };

/**
 * T-PUR-1: the suppliers a product can have as its default, by name: the
 * active ones that sell to us ("supplier" or "both"), plus the one it has
 * now even if it was archived since, so the form doesn't drop it.
 */
export function supplierChoices(
  contacts: Contact[],
  currentId: string | null = null,
): SupplierChoice[] {
  return contacts
    .filter(
      (c) =>
        (c.type === "supplier" || c.type === "both") &&
        (c.isActive || c.id === currentId),
    )
    .map((c) => ({ id: c.id, name: c.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Loads the choices above from the database: only suppliers (not every
 * contact, so a shop with many customers doesn't push them out), plus the
 * product's own one. */
export async function loadSupplierChoices(
  supabase: SupabaseClient,
  shopId: string,
  currentId: string | null = null,
): Promise<SupplierChoice[]> {
  let query = supabase
    .from("contacts")
    .select("id, name, type, is_active")
    .eq("shop_id", shopId);
  query = currentId
    ? query.or(
        `and(type.in.(supplier,both),is_active.is.true),id.eq.${currentId}`,
      )
    : query.in("type", ["supplier", "both"]).eq("is_active", true);
  const { data, error } = await query;
  if (error) throw error;
  return supplierChoices(
    (data ?? []).map((c) => ({
      id: c.id as string,
      name: c.name as string,
      type: c.type,
      isActive: c.is_active as boolean,
    })) as Contact[],
    currentId,
  );
}
