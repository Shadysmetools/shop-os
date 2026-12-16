import { documentTotal, lineTotal, overCreditLimitBy } from "@/lib/pricing";

import {
  MAX_SALES_LINES,
  MAX_SALES_QTY,
  MAX_SALES_TOTAL,
  type InvoicePayment,
  type NextResult,
  type PaymentInput,
  type QuickSaleInput,
  type QuickSaleResult,
  type QuotationInput,
  type SalesDocument,
  type SalesError,
  type SalesLine,
  type SalesPayment,
  type SalesRepository,
  type SalesResult,
} from "./sales-repository";
import { transition, type SalesStatus, type SalesType } from "./sales-status";

type Stored = Omit<SalesDocument, "related"> & {
  shopId: string;
  sourceId: string | null;
};
type NewProduct = { price: number; stock?: number; unit?: "piece" | "kg" };

const firstStatus = {
  quotation: "draft",
  order: "confirmed",
  invoice: "posted",
} as const;
const prefix = { quotation: "Q", order: "SO", invoice: "INV" };

const badLines = (lines: QuotationInput["lines"]) =>
  lines.length === 0 ||
  lines.length > MAX_SALES_LINES ||
  new Set(lines.map((l) => l.productId)).size < lines.length ||
  lines.some(
    ({ qty }) =>
      !(qty > 0 && qty <= MAX_SALES_QTY) || Number(qty.toFixed(3)) !== qty,
  );

const badPayment = ({ method, amount, received }: PaymentInput) =>
  !(amount > 0) ||
  (received !== undefined && (method !== "cash" || received < amount));
const sumOf = (payments: { amount: number }[]) =>
  payments.reduce((sum, p) => sum + p.amount, 0);

// T-SAL-1: an in-memory SalesRepository for unit tests. Acts as an owner.
// Tests add contacts and products with newContact() and newProduct().
export class FakeSalesRepository implements SalesRepository {
  private documents = new Map<string, Stored>(); // in the order they were made
  private paidAtSale = new Map<string, PaymentInput[]>(); // of a quick sale
  private contacts = new Map<
    string,
    { shopId: string; name: string; limit: number | null; balance: number }
  >();
  private products = new Map<
    string,
    Required<NewProduct> & { shopId: string }
  >();

  newContact(shopId: string, name: string): string {
    const id = crypto.randomUUID();
    this.contacts.set(id, { shopId, name, limit: null, balance: 0 });
    return id;
  }
  newProduct(shopId: string, product: NewProduct): string {
    const id = crypto.randomUUID();
    this.products.set(id, { shopId, stock: 0, unit: "piece", ...product });
    return id;
  }
  balance(id: string) {
    return this.contacts.get(id)!.balance;
  }
  setCreditLimit(id: string, limit: number) {
    this.contacts.get(id)!.limit = limit;
  }
  setPrice(id: string, price: number) {
    this.products.get(id)!.price = price;
  }
  onHand(id: string) {
    return this.products.get(id)!.stock;
  }

  async saveQuotation(
    shopId: string,
    { id, contactId, lines }: QuotationInput,
  ): Promise<SalesResult> {
    if (badLines(lines)) return { ok: false, error: "invalidLines" };
    const old = this.documents.get(id);
    if (old && old.shopId !== shopId) return { ok: false, error: "notFound" };
    if (old && old.status !== "draft") return { ok: false, error: "locked" };
    const contact = this.contacts.get(contactId);
    if (contact?.shopId !== shopId)
      return { ok: false, error: "contactNotFound" };

    const priced = this.priced(shopId, lines, old?.lines);
    if ("error" in priced) return priced;
    const changes = { contactId, contactName: contact.name, ...priced };
    if (old) Object.assign(old, changes);
    else this.add(shopId, "quotation", changes, null, id);
    return { ok: true };
  }

  /** What the confirmed orders hold, like stock_reservations. */
  reserved(id: string) {
    return [...this.documents.values()]
      .filter((d) => d.type === "order" && d.status === "confirmed")
      .flatMap((d) => d.lines)
      .filter((l) => l.productId === id)
      .reduce((sum, l) => sum + l.qty, 0);
  }
  breakStock(id: string, qty: number) {
    this.products.get(id)!.stock -= qty;
  }

  async confirm(shopId: string, quotationId: string): Promise<NextResult> {
    const quotation = this.find(shopId, quotationId);
    if (quotation && transition(quotation, "converted").ok) {
      const short = this.short(
        quotation.lines,
        (id) => this.onHand(id) - this.reserved(id),
      );
      if (short) return short;
    }
    return this.next(shopId, quotationId, "converted", "order");
  }

  async invoice(
    shopId: string,
    orderId: string,
    { overLimitOk = false } = {},
  ): Promise<NextResult> {
    const order = this.find(shopId, orderId);
    if (order && transition(order, "invoiced").ok) {
      const short = this.short(order.lines, (id) => this.onHand(id));
      if (short) return short;
      const over = this.overLimit(order.contactId, order.total);
      if (over && !overLimitOk) return over;
    }
    const result = this.next(shopId, orderId, "invoiced", "invoice");
    if (result.ok) {
      this.move(order!.lines, -1);
      this.owe(order!, order!.total);
    }
    return result;
  }

  async addPayment(
    shopId: string,
    { id, invoiceId, ...payment }: InvoicePayment,
  ): Promise<SalesResult> {
    const invoice = this.find(shopId, invoiceId);
    if (!invoice) return { ok: false, error: "notFound" };
    if (badPayment(payment)) return { ok: false, error: "invalidPayment" };
    const old = invoice.payments.find((p) => p.id === id);
    if (
      old?.method === payment.method &&
      old.amount === payment.amount &&
      old.received === (payment.received ?? null)
    )
      return { ok: true };
    if (invoice.type !== "invoice" || invoice.status !== "posted")
      return { ok: false, error: "illegalMove" };
    if (old) return { ok: false, error: "locked" };
    if (sumOf(invoice.payments) + payment.amount > invoice.total)
      return { ok: false, error: "paymentTooBig" };
    this.pay(invoice, "in", payment, id);
    return { ok: true };
  }

  /** CON-6. The fake is an owner, so overLimitOk is enough to go on. */
  private overLimit(contactId: string | null, credit: number) {
    const contact = contactId ? this.contacts.get(contactId) : undefined;
    if (!contact || credit === 0) return null;
    const over = overCreditLimitBy(contact.balance, credit, contact.limit);
    return over > 0
      ? { ok: false as const, error: "overLimit" as const, over }
      : null;
  }
  private owe({ contactId }: Pick<Stored, "contactId">, amount: number) {
    if (contactId) this.contacts.get(contactId)!.balance += amount;
  }
  private pay(
    invoice: Stored,
    direction: SalesPayment["direction"],
    { method, amount, received }: PaymentInput,
    id: string = crypto.randomUUID(),
  ) {
    invoice.payments.push({
      id,
      direction,
      method,
      amount,
      received: received ?? null,
      createdAt: new Date().toISOString(),
    });
    this.owe(invoice, direction === "in" ? -amount : amount);
  }

  async quickSale(
    shopId: string,
    {
      id,
      lines,
      total,
      contactId = null,
      payments = total > 0 ? [{ method: "cash", amount: total }] : [],
      overLimitOk = false,
    }: QuickSaleInput,
  ): Promise<QuickSaleResult> {
    if (badLines(lines)) return { ok: false, error: "invalidLines" };
    if (
      payments.some(badPayment) ||
      new Set(payments.map((p) => p.method)).size < payments.length
    )
      return { ok: false, error: "invalidPayment" };
    const old = this.documents.get(id);
    if (old && old.shopId !== shopId) return { ok: false, error: "notFound" };
    if (old) {
      const same =
        old.type === "invoice" &&
        !old.sourceId &&
        old.contactId === contactId &&
        JSON.stringify(this.paidAtSale.get(id)) === JSON.stringify(payments) &&
        old.lines.length === lines.length &&
        lines.every((l) =>
          old.lines.some((o) => o.productId === l.productId && o.qty === l.qty),
        );
      return same ? { ok: true, id } : { ok: false, error: "locked" };
    }
    const priced = this.priced(shopId, lines);
    if ("error" in priced) return priced;
    if (priced.total !== total)
      return {
        ok: false,
        error: "priceChanged",
        prices: priced.lines.map(({ productId, unitPrice }) => ({
          productId,
          unitPrice,
        })),
      };
    const contact = contactId ? this.contacts.get(contactId) : undefined;
    if (contactId && contact?.shopId !== shopId)
      return { ok: false, error: "contactNotFound" };
    const credit = total - sumOf(payments);
    if (credit < 0) return { ok: false, error: "paymentTooBig" };
    if (credit > 0 && !contact) return { ok: false, error: "customerRequired" };
    const short = this.short(
      priced.lines,
      (id) => this.onHand(id) - this.reserved(id),
    );
    if (short) return short;
    const over = this.overLimit(contactId, credit);
    if (over && !overLimitOk) return over;

    const contactName = contact?.name ?? null;
    this.add(
      shopId,
      "invoice",
      { contactId, contactName, ...priced },
      null,
      id,
    );
    this.move(priced.lines, -1);
    const invoice = this.documents.get(id)!;
    this.owe(invoice, total);
    for (const payment of payments) this.pay(invoice, "in", payment);
    this.paidAtSale.set(id, payments);
    return { ok: true, id };
  }

  async cancel(shopId: string, id: string): Promise<SalesResult> {
    const document = this.find(shopId, id);
    if (!document) return { ok: false, error: "notFound" };
    const moved = transition(document, "cancelled");
    if (!moved.ok) return moved;
    document.status = "cancelled";
    if (document.type === "invoice") {
      this.move(document.lines, 1);
      this.owe(document, -document.total);
      const paid = Object.groupBy(document.payments, (p) => p.method);
      for (const [method, payments] of Object.entries(paid))
        this.pay(document, "out", {
          method: method as PaymentInput["method"],
          amount: sumOf(payments),
        });
      // A quick sale has no order.
      const order = document.sourceId && this.find(shopId, document.sourceId);
      if (order) order.status = "confirmed";
    }
    return { ok: true };
  }

  async get(shopId: string, id: string) {
    const document = this.find(shopId, id);
    if (!document) return null;
    const related = [...this.documents.values()]
      .filter((d) => d.id === document.sourceId || d.sourceId === id)
      .map(({ id, type, number, status }) => ({ id, type, number, status }));
    return structuredClone({ ...document, related });
  }

  async list(
    shopId: string,
    {
      type,
      page,
      pageSize,
    }: { type: SalesType; page: number; pageSize: number },
  ) {
    const all = this.ofType(shopId, type).reverse();
    const start = (page - 1) * pageSize;
    return {
      items: structuredClone(all.slice(start, start + pageSize)),
      total: all.length,
    };
  }

  /** The lines with their prices: the product's, or the one quoted before. */
  private priced(
    shopId: string,
    lines: QuotationInput["lines"],
    quoted: SalesLine[] = [],
  ): { lines: SalesLine[]; total: number } | { ok: false; error: SalesError } {
    const saved: SalesLine[] = [];
    for (const { productId, qty } of lines) {
      const product = this.products.get(productId);
      if (product?.shopId !== shopId)
        return { ok: false, error: "productNotFound" };
      if (product.unit === "piece" && !Number.isInteger(qty))
        return { ok: false, error: "wholeUnits" };
      const unitPrice =
        quoted.find((l) => l.productId === productId)?.unitPrice ??
        product.price;
      saved.push({
        productId,
        nameAr: null,
        nameEn: "Product",
        unit: product.unit,
        qty,
        unitPrice,
        lineTotal: lineTotal(qty, unitPrice),
      });
    }
    const total = documentTotal(saved);
    if (total > MAX_SALES_TOTAL) return { ok: false, error: "totalTooBig" };
    return { lines: saved, total };
  }

  /** The first line there isn't enough of. */
  private short(lines: SalesLine[], stockOf: (productId: string) => number) {
    const line = lines.find((l) => stockOf(l.productId) < l.qty);
    return (
      line && {
        ok: false as const,
        error: "notEnoughStock" as const,
        productId: line.productId,
        available: Math.max(stockOf(line.productId), 0),
      }
    );
  }

  private find(shopId: string, id: string) {
    const document = this.documents.get(id);
    return document?.shopId === shopId ? document : undefined;
  }

  private ofType(shopId: string, type: SalesType) {
    return [...this.documents.values()].filter(
      (d) => d.shopId === shopId && d.type === type,
    );
  }

  private next(
    shopId: string,
    id: string,
    to: SalesStatus,
    type: SalesType,
  ): NextResult {
    const from = this.find(shopId, id);
    if (!from) return { ok: false, error: "notFound" };
    const moved = transition(from, to);
    if (!moved.ok) return moved;
    from.status = to;
    return { ok: true, id: this.add(shopId, type, from, id) };
  }

  private add(
    shopId: string,
    type: SalesType,
    from: Pick<Stored, "contactId" | "contactName" | "lines" | "total">,
    sourceId: string | null,
    id: string = crypto.randomUUID(),
  ) {
    const number = this.ofType(shopId, type).length + 1;
    this.documents.set(id, {
      id,
      shopId,
      type,
      number: `${prefix[type]}-${String(number).padStart(4, "0")}`,
      status: firstStatus[type],
      contactId: from.contactId,
      contactName: from.contactName,
      lines: structuredClone(from.lines),
      total: from.total,
      payments: [],
      createdAt: new Date().toISOString(),
      sellerName: "Owner",
      sourceId,
    });
    return id;
  }

  private move(lines: SalesLine[], sign: 1 | -1) {
    for (const { productId, qty } of lines)
      this.products.get(productId)!.stock += sign * qty;
  }
}
