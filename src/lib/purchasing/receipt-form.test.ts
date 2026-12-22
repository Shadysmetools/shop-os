import { describe, expect, it } from "vitest";

import { overReceived, readReceipt } from "./receipt-form";

// T-PUR-2: the "Receive goods" form → one delivery.

const id = "3f1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f01";
const po = "4a1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f02";
const cream = "5b1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f03";
const oil = "6c1c2a4e-1b2c-4d3e-8f4a-5b6c7d8e9f04";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    id,
    poId: po,
    lines: JSON.stringify([{ productId: cream, qty: 6, unitCost: 2500 }]),
    note: "",
    ...fields,
  }))
    data.set(key, value);
  return data;
};

describe("readReceipt", () => {
  it("reads the delivery; an empty note is no note", () => {
    expect(readReceipt(form({}))).toEqual({
      ok: true,
      input: {
        id,
        poId: po,
        lines: [{ productId: cream, qty: 6, unitCost: 2500 }],
        note: null,
      },
    });
    const noted = readReceipt(form({ note: "  One free box  " }));
    expect(noted.ok && noted.input.note).toBe("One free box");
  });

  it("nothing arrived is a mistake", () => {
    expect(readReceipt(form({ lines: "[]" }))).toEqual({
      ok: false,
      error: "nothingReceived",
    });
  });

  it("refuses broken lines, a long note, a made-up id", () => {
    for (const lines of [
      "not json",
      JSON.stringify([{ productId: cream, qty: 0, unitCost: 1 }]),
      JSON.stringify([{ productId: cream, qty: 1, unitCost: -1 }]),
      JSON.stringify([{ productId: "x", qty: 1, unitCost: 1 }]),
    ])
      expect(readReceipt(form({ lines })), lines).toEqual({
        ok: false,
        error: "invalidLines",
      });
    expect(readReceipt(form({ note: "x".repeat(201) }))).toEqual({
      ok: false,
      error: "noteTooLong",
    });
    expect(readReceipt(form({ id: "nope" }))).toEqual({
      ok: false,
      error: "notFound",
    });
  });
});

describe("overReceived (asks to confirm, and for a note)", () => {
  const ordered = [
    { productId: cream, qty: 100, qtyReceived: 60 },
    { productId: oil, qty: 2.5, qtyReceived: 0 },
  ];

  it("names each line that gets more than is left, with what is left", () => {
    expect(
      overReceived(ordered, [
        { productId: cream, qty: 50 },
        { productId: oil, qty: 2.5 },
      ]),
    ).toEqual([{ productId: cream, left: 40 }]);
  });

  it("exactly the rest is fine", () => {
    expect(overReceived(ordered, [{ productId: cream, qty: 40 }])).toEqual([]);
  });

  it("a line already full counts as 0 left", () => {
    expect(
      overReceived(
        [{ productId: cream, qty: 10, qtyReceived: 12 }],
        [{ productId: cream, qty: 1 }],
      ),
    ).toEqual([{ productId: cream, left: 0 }]);
  });
});
