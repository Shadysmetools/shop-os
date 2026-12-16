import { describe, expect, it } from "vitest";

import {
  readDiscount,
  readInvoicePayment,
  readQty,
  readQuickSale,
  readQuotation,
} from "./quotation-form";
import { MAX_SALES_LINES } from "./sales-repository";

// T-SAL-1: the quotation form, used in the browser and in the Server Action.
describe("readQty", () => {
  it.each([
    ["3", "piece", 3],
    ["٣", "box", 3],
    ["2.5", "kg", 2.5],
    ["2,125", "kg", null], // looks like 2,125: refused
    ["٢٫٥", "liter", 2.5],
  ] as const)("%s %s: %s", (text, unit, qty) => {
    expect(readQty(text, unit)).toEqual(
      qty === null ? { ok: false, error: "qtyInvalid" } : { ok: true, qty },
    );
  });

  it.each(["", "0", "-1", "abc", "0.0001", "6221234567890"])(
    "%j is not a quantity",
    (text) => {
      expect(readQty(text, "kg")).toEqual({ ok: false, error: "qtyInvalid" });
    },
  );

  it("no half pieces or boxes", () => {
    for (const unit of ["piece", "box"] as const)
      expect(readQty("1.5", unit)).toEqual({ ok: false, error: "wholeUnits" });
  });
});

describe("readDiscount (T-SAL-5)", () => {
  it.each([
    ["", 0],
    ["0", 0],
    ["20.01", 20.01],
    ["٢٥", 25],
    ["12,5", 12.5],
    ["25%", 25],
    ["٢٥٪", 25],
    [" 100 % ", 100],
  ])("%j: %s", (text, pct) => {
    expect(readDiscount(text)).toEqual({ ok: true, pct });
  });
  it.each(["100.01", "-5", "20.001", "abc", "%", "6221000000017"])(
    "%j is not a discount",
    (text) => {
      expect(readDiscount(text)).toEqual({
        ok: false,
        error: "invalidDiscount",
      });
    },
  );
});

describe("readQuickSale (T-SAL-3)", () => {
  const sale = {
    id: crypto.randomUUID(),
    lines: [{ productId: crypto.randomUUID(), qty: 2 }],
    total: 2100,
  };
  const read = (changes: object) => {
    const data = new FormData();
    data.set("sale", JSON.stringify({ ...sale, ...changes }));
    return readQuickSale(data);
  };

  it("reads the lines and the total, and nothing else (no price)", () => {
    const lines = [{ ...sale.lines[0], unitPrice: 1 }];
    expect(read({ lines, discount: 5 })).toEqual({ ok: true, input: sale });
  });

  it("the discounts, on a line and on the whole sale", () => {
    const lines = [{ ...sale.lines[0], discountPct: 5 }];
    expect(read({ lines, discountPct: 12.5 })).toEqual({
      ok: true,
      input: { ...sale, lines, discountPct: 12.5 },
    });
    for (const bad of [-1, 101, "5"]) {
      const error = { ok: false, error: "invalidDiscount" };
      expect(read({ discountPct: bad })).toEqual(error);
      expect(read({ lines: [{ ...sale.lines[0], discountPct: bad }] })).toEqual(
        error,
      );
    }
  });

  it("says what is wrong", () => {
    const error = (changes: object) => {
      const result = read(changes);
      return result.ok ? null : result.error;
    };
    expect(error({ lines: [] })).toBe("linesRequired");
    expect(
      error({ lines: Array(MAX_SALES_LINES + 1).fill(sale.lines[0]) }),
    ).toBe("tooManyLines");
    for (const total of [-1, 1.5, "2100", undefined])
      expect(error({ total })).toBe("invalidLines");
    expect(error({ lines: "x" })).toBe("invalidLines");
    expect(readQuickSale(new FormData())).toEqual({
      ok: false,
      error: "invalidLines",
    });
  });
});

describe("payments from the browser (T-SAL-4)", () => {
  const sale = {
    id: crypto.randomUUID(),
    lines: [{ productId: crypto.randomUUID(), qty: 2 }],
    total: 2100,
  };
  const read = (changes: object) => {
    const data = new FormData();
    data.set("sale", JSON.stringify({ ...sale, ...changes }));
    return readQuickSale(data);
  };

  it("reads the customer, the payments and the yes to the limit", () => {
    const extra = {
      contactId: crypto.randomUUID(),
      payments: [{ method: "cash", amount: 1000, received: 1500 }],
      overLimitOk: true,
    };
    expect(read(extra)).toEqual({ ok: true, input: { ...sale, ...extra } });
  });

  it("refuses a payment that makes no sense", () => {
    for (const payment of [
      { method: "gold", amount: 5 },
      { method: "cash", amount: 0 },
      { method: "cash", amount: 1.5 },
      { method: "cash", amount: "5" },
      { method: "cash", amount: 5, received: -1 },
    ])
      expect(read({ payments: [payment] })).toEqual({
        ok: false,
        error: "invalidPayment",
      });
  });

  it("reads one payment for an invoice", () => {
    const payment = {
      id: crypto.randomUUID(),
      invoiceId: crypto.randomUUID(),
      method: "card",
      amount: 500,
    };
    const data = new FormData();
    data.set("payment", JSON.stringify({ ...payment, shopId: "x" }));
    expect(readInvoicePayment(data)).toEqual({ ok: true, input: payment });
    data.set("payment", JSON.stringify({ ...payment, invoiceId: "x" }));
    expect(readInvoicePayment(data)).toEqual({ ok: false, error: "notFound" });
    expect(readInvoicePayment(new FormData())).toMatchObject({ ok: false });
  });
});

describe("readQuotation", () => {
  const id = crypto.randomUUID();
  const line = { productId: crypto.randomUUID(), qty: 2 };
  function form(fields: Record<string, string> = {}) {
    const data = new FormData();
    const all = {
      id,
      contactId: id,
      lines: JSON.stringify([line]),
      ...fields,
    };
    for (const [key, value] of Object.entries(all)) data.set(key, value);
    return data;
  }

  it("reads the customer and the lines, and nothing else (no price)", () => {
    const lines = JSON.stringify([{ ...line, unitPrice: 1 }]);
    expect(readQuotation(form({ lines }))).toEqual({
      ok: true,
      input: { id, contactId: id, lines: [line] },
    });
  });

  it("reads the discounts (T-SAL-5)", () => {
    const lines = [{ ...line, discountPct: 25 }];
    const fields = { lines: JSON.stringify(lines), discountPct: "10" };
    expect(readQuotation(form(fields))).toEqual({
      ok: true,
      input: { id, contactId: id, lines, discountPct: 10 },
    });
  });

  it.each([
    [{ discountPct: "101" }, "invalidDiscount"],
    [{ contactId: "" }, "contactRequired"],
    [{ lines: "[]" }, "linesRequired"],
    [{ lines: "not json" }, "invalidLines"],
    [{ lines: '[{"productId":"x","qty":1}]' }, "invalidLines"],
    [
      { lines: JSON.stringify(Array(MAX_SALES_LINES + 1).fill(line)) },
      "tooManyLines",
    ],
    [{ id: "x" }, "notFound"],
  ])("%o: %s", (fields, error) => {
    expect(readQuotation(form(fields))).toEqual({ ok: false, error });
  });
});
