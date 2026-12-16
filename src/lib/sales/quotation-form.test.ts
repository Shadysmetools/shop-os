import { describe, expect, it } from "vitest";

import { readQty, readQuickSale, readQuotation } from "./quotation-form";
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

  it.each([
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
