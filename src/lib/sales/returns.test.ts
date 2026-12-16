import { describe, expect, it } from "vitest";

import { readReturn } from "./quotation-form";
import {
  canReturn,
  readReturnLines,
  returnedAll,
  returnedQty,
} from "./returns";
import type { SalesDocument, SalesLine } from "./sales-repository";

// T-SAL-6: the return form. What the returns are worth is tested in
// pricing.test.ts and sales-repository.contract.ts.

const line = (productId: string, qty: number, unit: SalesLine["unit"]) =>
  ({ productId, qty, unit }) as SalesLine;
const sale = (
  returned: { productId: string; qty: number }[][] = [],
): Pick<SalesDocument, "type" | "status" | "lines" | "returns"> => ({
  type: "invoice",
  status: "posted",
  lines: [line("phone", 3, "piece"), line("rice", 1.5, "kg")],
  returns: returned.map(
    (lines) => ({ lines }) as SalesDocument["returns"][number],
  ),
});

describe("readReturnLines", () => {
  it("reads only the boxes that are filled in, Arabic digits too", () => {
    expect(readReturnLines({ phone: "٢", rice: " " }, sale())).toEqual({
      lines: [{ productId: "phone", qty: 2 }],
      errors: {},
    });
    expect(readReturnLines({}, sale())).toEqual({ lines: [], errors: {} });
  });

  it("0 is none of it", () => {
    expect(readReturnLines({ phone: "0" }, sale()).lines).toEqual([]);
  });

  it("never more than was sold, less what came back before", () => {
    const errors = (phone: string, from = sale()) =>
      readReturnLines({ phone }, from).errors;
    expect(errors("4")).toEqual({ phone: { error: "tooMany", max: 3 } });
    expect(errors("3")).toEqual({});
    const after = sale([[{ productId: "phone", qty: 1 }]]);
    expect(errors("3", after)).toEqual({ phone: { error: "tooMany", max: 2 } });
    // A barcode scanned into the box.
    expect(errors("6221000000048")).toEqual({
      phone: { error: "tooMany", max: 3 },
    });
  });

  it("a box that is gone, because all of it came back meanwhile", () => {
    const after = sale([[{ productId: "phone", qty: 3 }]]);
    expect(readReturnLines({ phone: "1", rice: "1" }, after)).toEqual({
      lines: [{ productId: "rice", qty: 1 }],
      errors: {},
    });
  });

  it("no half pieces, no letters", () => {
    const { errors } = readReturnLines({ phone: "1.5", rice: "abc" }, sale());
    expect(errors).toEqual({
      phone: { error: "wholeUnits" },
      rice: { error: "qtyInvalid" },
    });
  });
});

describe("what came back until now", () => {
  it("adds up kilos exactly", () => {
    const kilos = sale([
      [{ productId: "rice", qty: 0.1 }],
      [{ productId: "rice", qty: 0.2 }],
    ]);
    expect(returnedQty(kilos, "rice")).toBe(0.3);
    expect(readReturnLines({ rice: "1.2" }, kilos).errors).toEqual({});
  });

  it("canReturn: a posted invoice, until everything is back", () => {
    expect(canReturn(sale())).toBe(true);
    expect(returnedAll(sale())).toBe(false);
    const all = sale([
      [{ productId: "phone", qty: 3 }],
      [{ productId: "rice", qty: 1.5 }],
    ]);
    expect(canReturn(all)).toBe(false);
    expect(returnedAll(all)).toBe(true);
    expect(canReturn({ ...sale(), status: "cancelled" })).toBe(false);
    expect(canReturn({ ...sale(), type: "order", status: "confirmed" })).toBe(
      false,
    );
  });
});

describe("readReturn: what the server accepts", () => {
  const input = {
    id: crypto.randomUUID(),
    invoiceId: crypto.randomUUID(),
    lines: [{ productId: crypto.randomUUID(), qty: 1 }],
    reason: "faulty",
    refund: 1000,
    refundMethod: "cash",
  };
  const read = (value: unknown) => {
    const data = new FormData();
    data.set(
      "return",
      typeof value === "string" ? value : JSON.stringify(value),
    );
    return readReturn(data);
  };

  it("a good one, also kept on the account", () => {
    expect(read(input)).toEqual({ ok: true, input });
    const kept = { ...input, refundMethod: null };
    expect(read(kept)).toEqual({ ok: true, input: kept });
  });

  it("refuses what makes no sense", () => {
    const error = (changes: object) => read({ ...input, ...changes });
    expect(error({ reason: "" })).toEqual({
      ok: false,
      error: "reasonRequired",
    });
    expect(error({ lines: [] })).toEqual({ ok: false, error: "nothingBack" });
    for (const bad of [{ refund: -1 }, { refund: 1.5 }, { refundMethod: "x" }])
      expect(error(bad)).toEqual({ ok: false, error: "invalidReturn" });
    expect(error({ invoiceId: "1" })).toEqual({ ok: false, error: "notFound" });
    expect(read("{")).toEqual({ ok: false, error: "invalidReturn" });
  });
});
