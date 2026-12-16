import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  InvoicePayment,
  LineInput,
  NextResult,
  PendingApproval,
  QuickSaleInput,
  QuickSaleResult,
  QuotationInput,
  ReturnInput,
  ReturnResult,
  SaleApproval,
  SaleReturn,
  SalesDocument,
  SalesError,
  SalesLine,
  SalesLink,
  SalesPayment,
  SalesRepository,
  SalesResult,
  SalesSummary,
} from "./sales-repository";
import type { SalesType } from "./sales-status";

// T-SAL-1: the real SalesRepository, the only code that touches the sales
// tables. It never writes to them: the database functions in the
// create_sales_documents migration check the rules and do each step in one
// transaction. Give it a client logged in as the user, so RLS applies.

const errors: Record<string, SalesError> = {
  sale_not_found: "notFound",
  sale_move_not_allowed: "illegalMove",
  sale_locked: "locked",
  sale_contact_not_found: "contactNotFound",
  sale_product_not_found: "productNotFound",
  sale_lines_invalid: "invalidLines",
  sale_whole_units_only: "wholeUnits",
  sale_total_too_big: "totalTooBig",
  sale_manager_only: "managerOnly",
  sale_discount_invalid: "invalidDiscount",
  sale_needs_approval: "needsApproval",
  sale_owner_only: "ownerOnly",
  sale_customer_required: "customerRequired",
  sale_payment_invalid: "invalidPayment",
  sale_payment_too_big: "paymentTooBig",
  sale_return_invalid: "invalidReturn",
  sale_refund_changed: "refundChanged",
  sale_has_returns: "hasReturns",
};

/** An expected problem is returned; anything else is thrown. */
function refused(error: PostgrestError): { ok: false; error: SalesError } {
  const known = errors[error.message];
  if (!known) throw error;
  return { ok: false, error: known };
}

/** The answer of a step that makes a document. */
function made(id: unknown, error: PostgrestError | null): NextResult {
  if (!error) return { ok: true, id: id as string };
  if (error.message === "sale_over_limit")
    return { ok: false, error: "overLimit", ...JSON.parse(error.details) };
  if (error.message !== "sale_not_enough_stock") return refused(error);
  // The database says which product, and how many there are.
  const short = JSON.parse(error.details) as {
    productId: string;
    available: number;
  };
  return { ok: false, error: "notEnoughStock", ...short };
}

const toRows = (lines: LineInput[]) =>
  lines.map(({ productId, qty, discountPct = 0 }) => ({
    product_id: productId,
    qty,
    discount_pct: discountPct,
  }));

const linkColumns = "id, type, number, status";
const summaryColumns = `${linkColumns}, contact_name, total, created_at, created_by_name`;
type SummaryRow = SalesLink & {
  contact_name: string | null;
  total: number;
  created_at: string;
  created_by_name: string | null;
};
type DocumentRow = SummaryRow & {
  contact_id: string | null;
  source_id: string | null;
  discount_pct: number;
  sales_lines: {
    product_id: string;
    name_ar: string | null;
    name_en: string | null;
    unit: SalesLine["unit"];
    qty: number;
    unit_price: number;
    discount_pct: number;
    line_total: number;
  }[];
  payments: (Omit<SalesPayment, "createdAt"> & { created_at: string })[];
  sales_returns: (Pick<SaleReturn, "id" | "reason" | "amount" | "refund"> & {
    refund_method: SaleReturn["refundMethod"];
    created_at: string;
    sales_return_lines: { product_id: string; qty: number }[];
  })[];
};

const toSummary = (row: SummaryRow): SalesSummary => ({
  id: row.id,
  type: row.type,
  number: row.number,
  status: row.status,
  contactName: row.contact_name,
  total: row.total,
  createdAt: row.created_at,
  sellerName: row.created_by_name,
});

export class SupabaseSalesRepository implements SalesRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async saveQuotation(
    shopId: string,
    { id, contactId, lines, discountPct = 0 }: QuotationInput,
  ): Promise<SalesResult> {
    const { error } = await this.supabase.rpc("save_quotation", {
      p_shop_id: shopId,
      p_id: id,
      p_contact_id: contactId,
      p_lines: toRows(lines),
      p_discount_pct: discountPct,
    });
    return error ? refused(error) : { ok: true };
  }

  async confirm(shopId: string, quotationId: string): Promise<NextResult> {
    const { data, error } = await this.supabase.rpc("confirm_quotation", {
      p_shop_id: shopId,
      p_id: quotationId,
    });
    return made(data, error);
  }

  async decideDiscount(
    shopId: string,
    orderId: string,
    approve: boolean,
  ): Promise<NextResult> {
    const { data, error } = await this.supabase.rpc("decide_discount", {
      p_shop_id: shopId,
      p_order_id: orderId,
      p_approve: approve,
    });
    return made(data, error);
  }

  async pendingApprovals(shopId: string): Promise<PendingApproval[]> {
    const { data, error } = await this.supabase.rpc("pending_approvals", {
      p_shop_id: shopId,
    });
    if (error) throw error;
    const rows = data as {
      order_id: string;
      number: string;
      contact_name: string | null;
      seller_name: string | null;
      created_at: string;
      discount_pct: number;
      subtotal: number;
      total: number;
      cost: number | null;
    }[];
    return rows.map((row) => ({
      orderId: row.order_id,
      number: row.number,
      contactName: row.contact_name,
      sellerName: row.seller_name,
      createdAt: row.created_at,
      discountPct: row.discount_pct,
      subtotal: row.subtotal,
      total: row.total,
      cost: row.cost,
    }));
  }

  async countPendingApprovals(shopId: string): Promise<number> {
    const { count, error } = await this.supabase
      .from("sales_documents")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", shopId)
      .eq("status", "pending");
    if (error) throw error;
    return count ?? 0;
  }

  private async approval(
    shopId: string,
    id: string,
  ): Promise<SaleApproval | null> {
    const { data, error } = await this.supabase.rpc("sale_approval", {
      p_shop_id: shopId,
      p_document_id: id,
    });
    if (error) throw error;
    const [row] = data as {
      status: SaleApproval["status"];
      discount_pct: number;
      decided_at: string | null;
      decided_by_name: string | null;
    }[];
    return row
      ? {
          status: row.status,
          discountPct: row.discount_pct,
          decidedAt: row.decided_at,
          decidedBy: row.decided_by_name,
        }
      : null;
  }

  async invoice(
    shopId: string,
    orderId: string,
    { overLimitOk = false } = {},
  ): Promise<NextResult> {
    const { data, error } = await this.supabase.rpc("create_sales_invoice", {
      p_shop_id: shopId,
      p_order_id: orderId,
      p_over_limit_ok: overLimitOk,
    });
    return made(data, error);
  }

  async addPayment(
    shopId: string,
    { id, invoiceId, method, amount, received }: InvoicePayment,
  ): Promise<SalesResult> {
    const { error } = await this.supabase.rpc("add_invoice_payment", {
      p_shop_id: shopId,
      p_id: id,
      p_invoice_id: invoiceId,
      p_method: method,
      p_amount: amount,
      p_received: received ?? null,
    });
    return error ? refused(error) : { ok: true };
  }

  async returnItems(
    shopId: string,
    { id, invoiceId, lines, reason, refund, refundMethod }: ReturnInput,
  ): Promise<ReturnResult> {
    const { error } = await this.supabase.rpc("return_sale", {
      p_shop_id: shopId,
      p_id: id,
      p_invoice_id: invoiceId,
      p_lines: lines.map((l) => ({ product_id: l.productId, qty: l.qty })),
      p_reason: reason,
      p_refund_method: refundMethod,
      p_refund: refund,
    });
    if (error?.message === "sale_return_too_many")
      return {
        ok: false,
        error: "tooManyReturned",
        ...(JSON.parse(error.details) as { productId: string; max: number }),
      };
    return error ? refused(error) : { ok: true };
  }

  async quickSale(
    shopId: string,
    sale: QuickSaleInput,
  ): Promise<QuickSaleResult> {
    const { data, error } = await this.supabase.rpc("quick_sale", {
      p_shop_id: shopId,
      p_id: sale.id,
      p_lines: toRows(sale.lines),
      p_total: sale.total,
      p_contact_id: sale.contactId ?? null,
      p_payments: sale.payments ?? null,
      p_over_limit_ok: sale.overLimitOk ?? false,
      p_discount_pct: sale.discountPct ?? 0,
    });
    if (error?.message === "sale_price_changed")
      return {
        ok: false,
        error: "priceChanged",
        prices: JSON.parse(error.details),
      };
    return made(data, error);
  }

  async cancel(shopId: string, id: string): Promise<SalesResult> {
    const { error } = await this.supabase.rpc("cancel_sale", {
      p_shop_id: shopId,
      p_id: id,
    });
    return error ? refused(error) : { ok: true };
  }

  async get(shopId: string, id: string): Promise<SalesDocument | null> {
    const { data, error } = await this.supabase
      .from("sales_documents")
      .select(
        `${summaryColumns}, contact_id, source_id, discount_pct, sales_lines(product_id, name_ar, name_en, unit, qty, unit_price, discount_pct, line_total), payments(id, direction, method, amount, received, created_at), sales_returns(id, reason, amount, refund, refund_method, created_at, sales_return_lines!return_id(product_id, qty))`,
      )
      .eq("shop_id", shopId)
      .eq("id", id)
      .order("position", { referencedTable: "sales_lines" })
      .order("seq", { referencedTable: "payments" })
      .order("seq", { referencedTable: "sales_returns" })
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as unknown as DocumentRow;

    const madeFrom = `source_id.eq.${row.id}`;
    const [related, approval] = await Promise.all([
      this.supabase
        .from("sales_documents")
        .select(linkColumns)
        .eq("shop_id", shopId)
        .or(row.source_id ? `${madeFrom},id.eq.${row.source_id}` : madeFrom)
        .order("created_at"),
      this.approval(shopId, id),
    ]);
    if (related.error) throw related.error;

    return {
      ...toSummary(row),
      contactId: row.contact_id,
      discountPct: row.discount_pct,
      approval,
      lines: row.sales_lines.map((line) => ({
        productId: line.product_id,
        nameAr: line.name_ar,
        nameEn: line.name_en,
        unit: line.unit,
        qty: line.qty,
        unitPrice: line.unit_price,
        discountPct: line.discount_pct,
        lineTotal: line.line_total,
      })),
      payments: row.payments.map(({ created_at, ...payment }) => ({
        ...payment,
        createdAt: created_at,
      })),
      returns: row.sales_returns.map((r) => ({
        id: r.id,
        reason: r.reason,
        amount: r.amount,
        refund: r.refund,
        refundMethod: r.refund_method,
        createdAt: r.created_at,
        lines: r.sales_return_lines.map((l) => ({
          productId: l.product_id,
          qty: l.qty,
        })),
      })),
      related: related.data as SalesLink[],
    };
  }

  async list(
    shopId: string,
    {
      type,
      page,
      pageSize,
    }: { type: SalesType; page: number; pageSize: number },
  ) {
    const matching = (head: boolean) =>
      this.supabase
        .from("sales_documents")
        .select(summaryColumns, { count: "exact", head })
        .eq("shop_id", shopId)
        .eq("type", type);
    const from = (page - 1) * pageSize;
    const { data, error, count } = await matching(false)
      .order("created_at", { ascending: false })
      .order("id") // made at the same moment: a fixed order between pages
      .range(from, from + pageSize - 1);
    // Past the last page: PostgREST answers PGRST103 and no count.
    if (error?.code === "PGRST103") {
      const counted = await matching(true);
      if (counted.error) throw counted.error;
      return { items: [], total: counted.count ?? 0 };
    }
    if (error) throw error;
    return {
      items: (data as unknown as SummaryRow[]).map(toSummary),
      total: count ?? 0,
    };
  }
}
