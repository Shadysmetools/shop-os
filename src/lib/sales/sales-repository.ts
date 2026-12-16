import type { Product } from "@/lib/products/product-repository";

import type { ReturnReason } from "./return-reasons";
import type { ReturnLine } from "./returns";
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
  discountPct: number; // 0 to 100, at most 2 decimals (T-SAL-5)
  lineTotal: number; // piastres, less the discount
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

/** How money changes hands (T-SAL-4). The first two are on the screens; a new
 * one is a new strategy in payment-methods.ts. "On account" is not here: it
 * is what is left to pay, on the customer's balance. */
export const paymentMethods = [
  "cash",
  "card",
  "wallet",
  "bank",
  "link",
] as const;
export type PaymentMethodKey = (typeof paymentMethods)[number];

export type PaymentInput = {
  method: PaymentMethodKey;
  amount: number; // piastres that stay in the shop
  received?: number; // cash only: what they handed over; the rest is change
};
/** Never changed or deleted. Money given back is a new one, "out". */
export type SalesPayment = {
  id: string;
  direction: "in" | "out";
  method: PaymentMethodKey;
  amount: number;
  received: number | null;
  createdAt: string;
};

/** T-SAL-6: items of an invoice that came back. Never changed or deleted. */
export type SaleReturn = {
  id: string;
  reason: ReturnReason;
  amount: number; // piastres: what the items cost the customer
  refund: number; // the part of it they had already paid
  refundMethod: PaymentMethodKey | null; // null: it stays on their account
  createdAt: string;
  lines: ReturnLine[];
};

/** T-SAL-5: a discount over 20%, and what the owner said. */
export type SaleApproval = {
  status: "pending" | "approved" | "rejected";
  discountPct: number; // the biggest one in the sale
  decidedAt: string | null;
  decidedBy: string | null; // a cashier gets the first name
};
/** One line of the owner's list. */
export type PendingApproval = {
  orderId: string;
  number: string;
  contactName: string | null;
  sellerName: string | null;
  createdAt: string;
  discountPct: number;
  subtotal: number; // piastres, before any discount
  total: number;
  cost: number | null; // null: a product has no cost price
};

export type SalesDocument = SalesSummary & {
  contactId: string | null;
  discountPct: number; // on the whole sale, after the lines' own
  // Its own; an invoice has its order's; a draft quotation the "no" that sent
  // it back.
  approval: SaleApproval | null;
  payments: SalesPayment[]; // oldest first; only an invoice has any
  returns: SaleReturn[]; // the same
  lines: SalesLine[];
  // The document it came from, and the ones made from it.
  related: SalesLink[];
};

/** discountPct left out = 0. */
export type LineInput = {
  productId: string;
  qty: number;
  discountPct?: number;
};

export type QuotationInput = {
  // Made by the app before saving: sending the same quotation twice (a lost
  // answer, a retry) saves one.
  id: string;
  contactId: string;
  lines: LineInput[];
  discountPct?: number; // on the whole sale
};

/** T-SAL-3: a sale at the counter. */
export type QuickSaleInput = {
  id: string; // made by the app, like a quotation's
  lines: LineInput[];
  discountPct?: number; // on the whole sale
  total: number; // piastres: what the customer was told
  contactId?: string | null;
  /** What was paid now, one per method. The rest goes on the customer's
   * balance. Left out = all of it, in cash. */
  payments?: PaymentInput[];
  overLimitOk?: boolean;
};

/** T-SAL-4: money for an invoice that isn't fully paid. */
export type InvoicePayment = PaymentInput & {
  id: string; // made by the app: sent twice, saved once
  invoiceId: string;
};

/** T-SAL-6. */
export type ReturnInput = {
  id: string; // made by the app: sent twice, saved once
  invoiceId: string;
  lines: ReturnLine[];
  reason: ReturnReason;
  refund: number; // planReturn(): what the screen said to give back
  /** How it's given back. Null: it stays on the customer's account. */
  refundMethod: PaymentMethodKey | null;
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
  | "invalidDiscount" // not 0 to 100, or more than 2 decimals
  | "needsApproval" // a quick sale over 20% that isn't the owner's
  | "ownerOnly" // somebody else deciding about a discount
  | "managerOnly" // a cashier cancelling an invoice
  | "customerRequired" // something is left to pay, and nobody to owe it
  | "invalidPayment"
  | "paymentTooBig" // more than is left to pay
  | "invalidReturn" // an unknown reason or way to give the money back
  | "refundChanged" // the money to give back is different by now
  | "hasReturns"; // cancelling an invoice after a return
export type SalesResult = { ok: true } | { ok: false; error: SalesError };
export type ReturnResult =
  | SalesResult
  // More than was sold and not returned yet: how many can come back.
  | { ok: false; error: "tooManyReturned"; productId: string; max: number };
/** A step that makes a new document: its id. */
export type NextResult =
  | { ok: true; id: string }
  | { ok: false; error: SalesError }
  | {
      ok: false;
      error: "notEnoughStock";
      productId: string;
      available: number;
    }
  // CON-6: on credit, this much over the customer's limit. An owner or
  // manager may go on with overLimitOk; from a cashier that changes nothing.
  | { ok: false; error: "overLimit"; over: number };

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
   * id. With a discount over 20% (D1) that isn't the owner's own, the order
   * is "pending": it holds nothing until the owner decides. */
  confirm(shopId: string, quotationId: string): Promise<NextResult>;
  /** T-SAL-5, only the owner. Yes: the order is confirmed and holds its
   * products, if there are enough. No: it's cancelled, and its quotation is a
   * draft again. Returns the order's id. */
  decideDiscount(
    shopId: string,
    orderId: string,
    approve: boolean,
  ): Promise<NextResult>;
  /** The orders that wait for the owner, oldest first. Empty for others. */
  pendingApprovals(shopId: string): Promise<PendingApproval[]>;
  countPendingApprovals(shopId: string): Promise<number>;
  /** Order → invoice: the stock goes out, and the order holds nothing any
   * more. The customer owes its total until it's paid. Returns the invoice's
   * id. */
  invoice(
    shopId: string,
    orderId: string,
    options?: { overLimitOk?: boolean },
  ): Promise<NextResult>;
  /** Take money for a posted invoice, at most what is left to pay. */
  addPayment(shopId: string, payment: InvoicePayment): Promise<SalesResult>;
  /** T-SAL-6: items of a posted invoice come back (D2): the stock goes up
   * ("returned"), and their worth comes off what the customer owes. What was
   * already paid for them is given back, or stays on their account. */
  returnItems(shopId: string, input: ReturnInput): Promise<ReturnResult>;
  /** Sell at once: a posted invoice with no quotation or order. A customer
   * only if you name one; they owe what isn't paid now.
   * Never takes what a confirmed order holds. Sending the same sale again
   * (same id) saves it once; "locked" if that id is another sale. */
  quickSale(shopId: string, sale: QuickSaleInput): Promise<QuickSaleResult>;
  /** Cancel a draft quotation, a pending order (its quotation is a draft
   * again), a confirmed order (its products are free again), or (owner, manager) an invoice: its stock comes back, its
   * order holds it and can be invoiced again, and what was paid is given
   * back (payments "out"; the customer owes nothing for it any more). Not
   * after a return: return the rest instead. */
  cancel(shopId: string, id: string): Promise<SalesResult>;
  /** Null if there is none, or it's not mine to see (D4). */
  get(shopId: string, id: string): Promise<SalesDocument | null>;
  /** One type, newest first, one page at a time; and how many there are. */
  list(
    shopId: string,
    search: { type: SalesType; page: number; pageSize: number },
  ): Promise<{ items: SalesSummary[]; total: number }>;
}
