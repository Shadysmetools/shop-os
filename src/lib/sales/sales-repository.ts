import type { Product } from "@/lib/products/product-repository";

import type { SalesStatus, SalesType } from "./sales-status";

// T-SAL-1: quotations, orders and invoices (PRD 04). One table, three types;
// each step makes a NEW document with its own number and the same lines:
//   quotation Q-0001 → order SO-0001 → invoice INV-0001
//
// The app talks to sales ONLY through this interface (ADR 0004):
//   - supabase-sales-repository.ts: the real one (RLS applies)
//   - fake-sales-repository.ts: in memory, for unit tests
// Both must pass sales-repository.contract.ts.

/** A copy of the product when it was quoted: later changes don't touch it. */
export type SalesLine = {
  productId: string;
  nameAr: string | null;
  nameEn: string | null;
  unit: Product["unit"];
  qty: number;
  unitPrice: number; // piastres
  lineTotal: number; // piastres
};

export type SalesLink = {
  id: string;
  type: SalesType;
  number: string;
  status: SalesStatus;
};

export type SalesSummary = SalesLink & {
  contactName: string | null;
  total: number; // piastres
  createdAt: string;
  sellerName: string | null; // who made the quotation
};

export type SalesDocument = SalesSummary & {
  contactId: string | null;
  lines: SalesLine[];
  // The document it came from, and the ones made from it.
  related: SalesLink[];
};

export type QuotationInput = {
  // Made by the app before saving: sending the same quotation twice (a lost
  // answer, a retry) saves one.
  id: string;
  contactId: string;
  lines: { productId: string; qty: number }[];
};

/** T-SAL-3: a sale at the counter. */
export type QuickSaleInput = {
  id: string; // made by the app, like a quotation's
  lines: { productId: string; qty: number }[];
  total: number; // piastres: what the customer was told
};

/** Expected problems, returned (not thrown) so callers must handle them. */
export type SalesError =
  | "notFound"
  | "illegalMove" // not in the status map
  | "locked" // only a draft quotation can be edited
  | "contactNotFound"
  | "productNotFound"
  | "invalidLines" // none, too many, the same product twice, a bad quantity
  | "wholeUnits" // half a piece
  | "totalTooBig"
  | "managerOnly"; // a cashier cancelling an invoice
export type SalesResult = { ok: true } | { ok: false; error: SalesError };
/** A step that makes a new document: its id. */
export type NextResult =
  | { ok: true; id: string }
  | { ok: false; error: SalesError }
  | {
      ok: false;
      error: "notEnoughStock";
      productId: string;
      available: number;
    };

export type QuickSaleResult =
  | NextResult
  // A price changed since it was scanned: the prices of all the lines now.
  | {
      ok: false;
      error: "priceChanged";
      prices: { productId: string; unitPrice: number }[];
    };

// Same as the database.
export const MAX_SALES_LINES = 200;
export const MAX_SALES_QTY = 999_999_999;
export const MAX_SALES_TOTAL = 1_000_000_000_000; // 10 billion EGP

export interface SalesRepository {
  /** Add a draft quotation, or change it (same id). Prices come from the
   * products; a line that was already there keeps its price. */
  saveQuotation(shopId: string, input: QuotationInput): Promise<SalesResult>;
  /** Quotation → order, which holds its products (T-SAL-2): available goes
   * down, on hand doesn't. Refused if less is available. Returns the order's
   * id. */
  confirm(shopId: string, quotationId: string): Promise<NextResult>;
  /** Order → invoice: the stock goes out, and the order holds nothing any
   * more. Returns the invoice's id. */
  invoice(shopId: string, orderId: string): Promise<NextResult>;
  /** Sell at once: a posted invoice with no customer, quotation or order.
   * Never takes what a confirmed order holds. Sending the same sale again
   * (same id) saves it once; "locked" if that id is another sale. */
  quickSale(shopId: string, sale: QuickSaleInput): Promise<QuickSaleResult>;
  /** Cancel a draft quotation, a confirmed order (its products are free
   * again), or (owner, manager) an invoice: its stock comes back, and its
   * order holds it and can be invoiced again. */
  cancel(shopId: string, id: string): Promise<SalesResult>;
  /** Null if there is none, or it's not mine to see (D4). */
  get(shopId: string, id: string): Promise<SalesDocument | null>;
  /** One type, newest first, one page at a time; and how many there are. */
  list(
    shopId: string,
    search: { type: SalesType; page: number; pageSize: number },
  ): Promise<{ items: SalesSummary[]; total: number }>;
}
