import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  PurchaseError,
  PurchaseFilter,
  PurchaseLine,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseOrderSummary,
  PurchaseRepository,
  PurchaseResult,
  ReceiptInput,
} from "./purchase-repository";
import type { PurchaseStatus } from "./purchase-status";

// T-PUR-1: the real PurchaseRepository, the only code that touches the
// purchase tables. It never writes to them: the database functions in the
// purchase_orders migration check the rules. Give it a client logged in as
// the user, so RLS applies.

const errors: Record<string, PurchaseError> = {
  purchase_not_found: "notFound",
  purchase_move_not_allowed: "illegalMove",
  purchase_locked: "locked",
  purchase_supplier_not_found: "supplierNotFound",
  purchase_product_not_found: "productNotFound",
  purchase_lines_invalid: "invalidLines",
  purchase_whole_units_only: "wholeUnits",
  purchase_total_too_big: "totalTooBig",
  purchase_date_invalid: "invalidDate",
  purchase_not_receivable: "notReceivable",
  purchase_note_required: "noteRequired",
};

/** An expected problem is returned; anything else is thrown. */
function answer(error: PostgrestError | null): PurchaseResult {
  if (!error) return { ok: true };
  const known = errors[error.message];
  if (!known) throw error;
  return { ok: false, error: known };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const summaryColumns =
  "id, number, status, supplier_id, expected_date, total, created_at, created_by_name, supplier:contacts!inner(name, phone)";
type SummaryRow = {
  id: string;
  number: string;
  status: PurchaseStatus;
  supplier_id: string;
  expected_date: string | null;
  total: number;
  created_at: string;
  created_by_name: string | null;
  supplier: { name: string; phone: string | null };
};
type ReceiptRow = {
  id: string;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
  goods_receipt_lines: {
    product_id: string;
    qty: number;
    unit_cost: number;
  }[];
};
type OrderRow = SummaryRow & {
  goods_receipts: ReceiptRow[];
  purchase_lines: {
    product_id: string;
    name_ar: string | null;
    name_en: string | null;
    unit: PurchaseLine["unit"];
    qty_ordered: number;
    qty_received: number;
    unit_cost: number;
    line_total: number;
  }[];
};

const toSummary = (row: SummaryRow): PurchaseOrderSummary => ({
  id: row.id,
  number: row.number,
  status: row.status,
  supplierId: row.supplier_id,
  supplierName: row.supplier.name,
  expectedDate: row.expected_date,
  total: row.total,
  createdAt: row.created_at,
  createdByName: row.created_by_name,
});

export class SupabasePurchaseRepository implements PurchaseRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async save(shopId: string, input: PurchaseOrderInput) {
    const { error } = await this.supabase.rpc("save_purchase_order", {
      p_shop_id: shopId,
      p_id: input.id,
      p_supplier_id: input.supplierId,
      p_expected_date: input.expectedDate,
      p_lines: input.lines.map((line) => ({
        product_id: line.productId,
        qty: line.qty,
        unit_cost: line.unitCost,
      })),
    });
    return answer(error);
  }

  async markSent(shopId: string, id: string) {
    const { error } = await this.supabase.rpc("mark_purchase_order_sent", {
      p_shop_id: shopId,
      p_id: id,
    });
    return answer(error);
  }

  async cancel(shopId: string, id: string) {
    const { error } = await this.supabase.rpc("cancel_purchase_order", {
      p_shop_id: shopId,
      p_id: id,
    });
    return answer(error);
  }

  async list(shopId: string, filter: PurchaseFilter = {}) {
    let query = this.supabase
      .from("purchase_orders")
      .select(summaryColumns)
      .eq("shop_id", shopId);
    if (filter.status) query = query.eq("status", filter.status);
    if (filter.supplierId && uuid.test(filter.supplierId))
      query = query.eq("supplier_id", filter.supplierId);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id")
      .limit(200);
    if (error) throw error;
    return (data as unknown as SummaryRow[]).map(toSummary);
  }

  async get(shopId: string, id: string): Promise<PurchaseOrder | null> {
    if (!uuid.test(id)) return null;
    const { data, error } = await this.supabase
      .from("purchase_orders")
      .select(
        `${summaryColumns}, purchase_lines(product_id, name_ar, name_en, unit, qty_ordered, qty_received, unit_cost, line_total), goods_receipts(id, note, created_at, created_by_name, goods_receipt_lines(product_id, qty, unit_cost))`,
      )
      .eq("shop_id", shopId)
      .eq("id", id)
      .order("position", { referencedTable: "purchase_lines" })
      .order("created_at", { referencedTable: "goods_receipts" })
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as unknown as OrderRow;
    const lines = row.purchase_lines.map((line) => ({
      productId: line.product_id,
      nameAr: line.name_ar,
      nameEn: line.name_en,
      unit: line.unit,
      qty: Number(line.qty_ordered),
      qtyReceived: Number(line.qty_received),
      unitCost: line.unit_cost,
      lineTotal: line.line_total,
    }));
    // A receipt's lines in the order's line order, named like the order.
    const position = new Map(lines.map((line, i) => [line.productId, i]));
    const receipts = row.goods_receipts.map((receipt) => ({
      id: receipt.id,
      receivedAt: receipt.created_at,
      receivedByName: receipt.created_by_name,
      note: receipt.note,
      lines: receipt.goods_receipt_lines
        .map((line) => {
          const ordered = lines[position.get(line.product_id) ?? -1];
          return {
            productId: line.product_id,
            nameAr: ordered?.nameAr ?? null,
            nameEn: ordered?.nameEn ?? null,
            unit: ordered?.unit ?? "piece",
            qty: Number(line.qty),
            unitCost: line.unit_cost,
          };
        })
        .sort(
          (a, b) =>
            (position.get(a.productId) ?? 0) - (position.get(b.productId) ?? 0),
        ),
    }));
    return {
      ...toSummary(row),
      supplierPhone: row.supplier.phone,
      lines,
      receipts,
    };
  }

  async receive(shopId: string, input: ReceiptInput) {
    const { error } = await this.supabase.rpc("receive_purchase_order", {
      p_shop_id: shopId,
      p_id: input.id,
      p_po_id: input.poId,
      p_lines: input.lines.map((line) => ({
        product_id: line.productId,
        qty: line.qty,
        unit_cost: line.unitCost,
      })),
      p_note: input.note,
    });
    return answer(error);
  }
}
