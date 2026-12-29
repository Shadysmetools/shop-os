import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type { SupplierPaymentMethod } from "./supplier-payment";

// T-PUR-4 (PRD 05): what we owe a supplier, and what we paid. A delivery
// makes a bill, a payment brings the balance down; both are lines of the
// contact ledger (T-CON-4), which is where the balance comes from. Owners and
// managers only (RLS): for anybody else the lists are empty.
//
// Nothing here writes to a table: receive_purchase_order makes the bill and
// pay_supplier the payment, and they check the rules.

export type SupplierBill = {
  id: string;
  number: string; // BILL-0001
  total: number; // piastres
  at: string;
  order: { id: string; number: string };
};

export type SupplierPayment = {
  id: string;
  method: SupplierPaymentMethod;
  amount: number; // piastres
  note: string | null;
  at: string;
  byName: string | null;
};

export type SupplierPaymentInput = {
  /** Made by the browser, so sending twice pays once. */
  id: string;
  supplierId: string;
  method: SupplierPaymentMethod;
  amount: number;
  note: string | null;
};

const errors = {
  contact_not_found: "supplierNotFound",
  supplier_payment_invalid: "paymentInvalid",
  supplier_payment_too_big: "paymentTooBig", // more than we owe
  supplier_payment_used: "paymentUsed", // this id is another payment
  contact_manager_only: "notAllowed",
} as const;
export type SupplierPaymentError = (typeof errors)[keyof typeof errors];
export type SupplierPaymentResult =
  { ok: true } | { ok: false; error: SupplierPaymentError };

function answer(error: PostgrestError | null): SupplierPaymentResult {
  if (!error) return { ok: true };
  const known = errors[error.message as keyof typeof errors];
  if (!known) throw error;
  return { ok: false, error: known };
}

/** The lists show at most this many, the newest. */
export const SUPPLIER_LIST_LIMIT = 50;

type BillRow = {
  id: string;
  number: string;
  total: number;
  created_at: string;
  receipt: { order: { id: string; number: string } };
};
type PaymentRow = {
  id: string;
  method: SupplierPaymentMethod;
  amount: number;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
};

export class SupabaseSupplierAccounts {
  constructor(private readonly supabase: SupabaseClient) {}

  /** Newest first. */
  async bills(shopId: string, supplierId: string): Promise<SupplierBill[]> {
    const { data, error } = await this.supabase
      .from("supplier_bills")
      .select(
        "id, number, total, created_at, receipt:goods_receipts!inner(order:purchase_orders!inner(id, number))",
      )
      .eq("shop_id", shopId)
      .eq("supplier_id", supplierId)
      .order("created_at", { ascending: false })
      .order("id")
      .limit(SUPPLIER_LIST_LIMIT);
    if (error) throw error;
    return (data as unknown as BillRow[]).map((row) => ({
      id: row.id,
      number: row.number,
      total: row.total,
      at: row.created_at,
      order: row.receipt.order,
    }));
  }

  /** Newest first. */
  async payments(
    shopId: string,
    supplierId: string,
  ): Promise<SupplierPayment[]> {
    const { data, error } = await this.supabase
      .from("supplier_payments")
      .select("id, method, amount, note, created_at, created_by_name")
      .eq("shop_id", shopId)
      .eq("supplier_id", supplierId)
      .order("created_at", { ascending: false })
      .order("id")
      .limit(SUPPLIER_LIST_LIMIT);
    if (error) throw error;
    return (data as PaymentRow[]).map((row) => ({
      id: row.id,
      method: row.method,
      amount: row.amount,
      note: row.note,
      at: row.created_at,
      byName: row.created_by_name,
    }));
  }

  async pay(shopId: string, input: SupplierPaymentInput) {
    const { error } = await this.supabase.rpc("pay_supplier", {
      p_shop_id: shopId,
      p_id: input.id,
      p_supplier_id: input.supplierId,
      p_method: input.method,
      p_amount: input.amount,
      p_note: input.note,
    });
    return answer(error);
  }
}
