import { describe, expect, it } from "vitest";

import { readCost, readPurchaseOrder } from "./purchase-form";

const id = "3f1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f01";
const supplier = "4a1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f02";
const product = "5b1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f03";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    id,
    supplierId: supplier,
    expectedDate: "2027-01-10",
    lines: JSON.stringify([{ productId: product, qty: 12, unitCost: 2500 }]),
    ...fields,
  }))
    data.set(key, value);
  return data;
};

describe("readCost (what the owner typed as a unit cost)", () => {
  it("reads pounds into piastres, Arabic digits too", () => {
    expect(readCost("25", 2)).toEqual({ ok: true, cost: 2500 });
    expect(readCost("١٩٫٩٩", 2)).toEqual({ ok: true, cost: 1999 });
    expect(readCost("0", 2)).toEqual({ ok: true, cost: 0 });
  });

  it("refuses an empty box, a negative or too many decimals", () => {
    for (const text of ["", " ", "-1", "1.999", "abc"])
      expect(readCost(text, 2), text).toEqual({
        ok: false,
        error: "costInvalid",
      });
  });
});

describe("readPurchaseOrder (the form, again on the server)", () => {
  it("reads a good order", () => {
    expect(readPurchaseOrder(form({}))).toEqual({
      ok: true,
      input: {
        id,
        supplierId: supplier,
        expectedDate: "2027-01-10",
        lines: [{ productId: product, qty: 12, unitCost: 2500 }],
      },
    });
    expect(readPurchaseOrder(form({ expectedDate: "" }))).toMatchObject({
      ok: true,
      input: { expectedDate: null },
    });
  });

  it("says what is missing or wrong", () => {
    for (const [fields, error] of [
      [{ supplierId: "" }, "supplierRequired"],
      [{ lines: "[]" }, "linesRequired"],
      [{ lines: "nope" }, "invalidLines"],
      [
        {
          lines: JSON.stringify([
            { productId: product, qty: 1, unitCost: 1.5 },
          ]),
        },
        "invalidLines",
      ],
      [{ expectedDate: "10/01/2027" }, "invalidDate"],
      [{ id: "x" }, "notFound"],
    ] as const)
      expect(readPurchaseOrder(form(fields)), JSON.stringify(fields)).toEqual({
        ok: false,
        error,
      });
  });
});
