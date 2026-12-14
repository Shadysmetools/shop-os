import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  NextResult,
  QuickSaleInput,
  QuickSaleResult,
  QuotationInput,
  SalesDocument,
  SalesError,
  SalesLine,
  SalesLink,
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
  if (error.message !== "sale_not_enough_stock") return refused(error);
  // The database says which product, and how many there are.
  const short = JSON.parse(error.details) as {
    productId: string;
    available: number;
  };
  return { ok: false, error: "notEnoughStock", ...short };
}

const toRows = (lines: QuotationInput["lines"]) =>
  lines.map(({ productId, qty }) => ({ product_id: productId, qty }));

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
  sales_lines: {
    product_id: string;
    name_ar: string | null;
    name_en: string | null;
    unit: SalesLine["unit"];
    qty: number;
    unit_price: number;
    line_total: number;
  }[];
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
    { id, contactId, lines }: QuotationInput,
  ): Promise<SalesResult> {
    const { error } = await this.supabase.rpc("save_quotation", {
      p_shop_id: shopId,
      p_id: id,
      p_contact_id: contactId,
      p_lines: toRows(lines),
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

  async invoice(shopId: string, orderId: string): Promise<NextResult> {
    const { data, error } = await this.supabase.rpc("create_sales_invoice", {
      p_shop_id: shopId,
      p_order_id: orderId,
    });
    return made(data, error);
  }

  async quickSale(
    shopId: string,
    { id, lines, total }: QuickSaleInput,
  ): Promise<QuickSaleResult> {
    const { data, error } = await this.supabase.rpc("quick_sale", {
      p_shop_id: shopId,
      p_id: id,
      p_lines: toRows(lines),
      p_total: total,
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
        `${summaryColumns}, contact_id, source_id, sales_lines(product_id, name_ar, name_en, unit, qty, unit_price, line_total)`,
      )
      .eq("shop_id", shopId)
      .eq("id", id)
      .order("position", { referencedTable: "sales_lines" })
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as unknown as DocumentRow;

    const madeFrom = `source_id.eq.${row.id}`;
    const related = await this.supabase
      .from("sales_documents")
      .select(linkColumns)
      .eq("shop_id", shopId)
      .or(row.source_id ? `${madeFrom},id.eq.${row.source_id}` : madeFrom)
      .order("created_at");
    if (related.error) throw related.error;

    return {
      ...toSummary(row),
      contactId: row.contact_id,
      lines: row.sales_lines.map((line) => ({
        productId: line.product_id,
        nameAr: line.name_ar,
        nameEn: line.name_en,
        unit: line.unit,
        qty: line.qty,
        unitPrice: line.unit_price,
        lineTotal: line.line_total,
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
