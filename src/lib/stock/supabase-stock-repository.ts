import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  StockChange,
  StockError,
  StockMovement,
  StockRepository,
  StockResult,
} from "./stock-repository";

// T-INV-3: the real StockRepository, the only code that touches the stock
// ledger. It never writes to the stock_movements table: it calls the
// database functions from the create_stock_movements migration, which
// check the rules (your shop, your role, never below zero) and insert.
// Give it a client logged in as the user, so RLS applies.

type HistoryRow = {
  id: string;
  type: StockMovement["type"];
  reason: StockMovement["reason"];
  note: string | null;
  qty: number | string;
  created_at: string;
  user_name: string | null;
  user_email: string | null;
  user_deleted: boolean;
};

// adjust_stock raises these message keys for expected problems.
const knownErrors: Record<string, StockError> = {
  stock_product_not_found: "notFound",
  stock_qty_invalid: "invalidQty",
  stock_note_too_long: "noteTooLong",
  stock_below_zero: "belowZero",
  stock_opening_exists: "openingExists",
  stock_whole_units_only: "wholeUnitsOnly",
  stock_reason_required: "reasonRequired",
};

export class SupabaseStockRepository implements StockRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async onHand(productId: string): Promise<number> {
    const { data, error } = await this.supabase.rpc("stock_on_hand", {
      p_product_id: productId,
    });
    if (error) throw error;
    return Number(data);
  }

  async onHandMany(
    shopId: string,
    productIds: string[],
  ): Promise<Map<string, number>> {
    if (productIds.length === 0) return new Map();
    const { data, error } = await this.supabase.rpc("stock_on_hand_many", {
      p_shop_id: shopId,
      p_product_ids: productIds,
    });
    if (error) throw error;
    return new Map(
      (data as { product_id: string; on_hand: number | string }[]).map(
        (row) => [row.product_id, Number(row.on_hand)],
      ),
    );
  }

  async history(productId: string, limit = 50): Promise<StockMovement[]> {
    const { data, error } = await this.supabase.rpc("stock_history", {
      p_product_id: productId,
      p_limit: limit,
    });
    if (error) throw error;
    return (data as HistoryRow[]).map((row) => ({
      id: row.id,
      type: row.type,
      reason: row.reason,
      note: row.note,
      qty: Number(row.qty),
      createdAt: row.created_at,
      userName: row.user_name,
      userEmail: row.user_email,
      userDeleted: row.user_deleted,
    }));
  }

  async change(productId: string, change: StockChange): Promise<StockResult> {
    const { error } = await this.supabase.rpc("adjust_stock", {
      p_product_id: productId,
      p_type: change.type,
      p_qty: change.qty,
      p_reason: change.type === "adjustment" ? change.reason : null,
      p_note: change.note,
    });
    if (!error) return { ok: true };
    const known = knownErrors[error.message];
    if (known) return { ok: false, error: known };
    // Anything else (for example a cashier: 42501) is not expected here.
    throw error;
  }
}
