import type { Product } from "@/lib/products/product-repository";

import type { PurchaseStatus } from "./purchase-status";

// T-PUR-1: purchase orders to suppliers (PRD 05). A purchase order is what we
// asked a supplier to send, at what cost. It never changes stock: only a goods
// receipt does (T-PUR-2).
//
// The app talks to purchase orders ONLY through this interface; the real one
// is supabase-purchase-repository.ts (RLS applies). Owners and managers only:
// the lines are cost prices, which a cashier must not see (T-INV-8).

export type PurchaseLineInput = {
  productId: string;
  qty: number;
  unitCost: number; // piastres
};

export type PurchaseOrderInput = {
  /** Made by the browser, so saving twice saves once. */
  id: string;
  supplierId: string;
  expectedDate: string | null; // yyyy-mm-dd
  lines: PurchaseLineInput[];
};

/** A copy of the product when it was ordered. */
export type PurchaseLine = PurchaseLineInput & {
  nameAr: string | null;
  nameEn: string | null;
  unit: Product["unit"];
  qtyReceived: number;
  lineTotal: number; // piastres
};

export type PurchaseOrderSummary = {
  id: string;
  number: string; // PO-0001
  status: PurchaseStatus;
  supplierId: string;
  supplierName: string;
  expectedDate: string | null;
  total: number; // piastres
  createdAt: string;
  createdByName: string | null;
};

/** T-PUR-2: one delivery. What really arrived, at the cost charged. */
export type ReceiptInput = {
  /** Made by the browser, so sending twice records one delivery. */
  id: string;
  poId: string;
  lines: PurchaseLineInput[]; // qty = what arrived now
  /** Why. Required when more than the rest of a line arrived. */
  note: string | null;
};

export type ReceiptLine = PurchaseLineInput & {
  nameAr: string | null;
  nameEn: string | null;
  unit: Product["unit"];
};

export type Receipt = {
  id: string;
  receivedAt: string;
  receivedByName: string | null;
  note: string | null;
  lines: ReceiptLine[];
};

export type PurchaseOrder = PurchaseOrderSummary & {
  supplierPhone: string | null;
  lines: PurchaseLine[];
  receipts: Receipt[]; // oldest first
};

export type PurchaseError =
  | "notFound"
  | "illegalMove"
  | "locked"
  | "supplierNotFound"
  | "productNotFound"
  | "invalidLines"
  | "wholeUnits"
  | "totalTooBig"
  | "invalidDate"
  // T-PUR-2, receiving:
  | "notReceivable" // not sent, cancelled, or everything arrived
  | "noteRequired"; // more than ordered arrived: say why

export type PurchaseResult = { ok: true } | { ok: false; error: PurchaseError };

export type PurchaseFilter = {
  status?: PurchaseStatus;
  supplierId?: string;
};

export interface PurchaseRepository {
  /** Makes the draft (PO-0001, PO-0002, ...) or changes its lines. */
  save(shopId: string, input: PurchaseOrderInput): Promise<PurchaseResult>;
  markSent(shopId: string, id: string): Promise<PurchaseResult>;
  cancel(shopId: string, id: string): Promise<PurchaseResult>;
  /** Newest first. */
  list(
    shopId: string,
    filter?: PurchaseFilter,
  ): Promise<PurchaseOrderSummary[]>;
  get(shopId: string, id: string): Promise<PurchaseOrder | null>;
  /** T-PUR-2: a delivery. Stock goes up, the order's status follows. */
  receive(shopId: string, input: ReceiptInput): Promise<PurchaseResult>;
}
