import { describe, expect, it } from "vitest";

import { readSupplierPayment } from "./supplier-payment";

// T-PUR-4: the "Pay supplier" form.

const id = crypto.randomUUID();
const supplierId = crypto.randomUUID();
const form = (changes: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    id,
    supplierId,
    method: "bank",
    amount: "1000",
    note: "",
    ...changes,
  }))
    data.set(key, value);
  return data;
};

describe("readSupplierPayment", () => {
  it("reads a payment; an empty note is none", () => {
    expect(readSupplierPayment(form(), 2, 150000)).toEqual({
      ok: true,
      input: { id, supplierId, method: "bank", amount: 100000, note: null },
    });
  });

  it("Arabic digits and a note with spaces around it", () => {
    const read = readSupplierPayment(
      form({ amount: "١٠٠٫٥", method: "cash", note: "  عربون  " }),
      2,
    );
    expect(read).toMatchObject({
      ok: true,
      input: { method: "cash", amount: 10050, note: "عربون" },
    });
  });

  it("not more than we owe, cash neither: a supplier gives no change", () => {
    for (const method of ["cash", "bank", "wallet"])
      expect(
        readSupplierPayment(form({ method, amount: "1500.01" }), 2, 150000),
      ).toEqual({ ok: false, errors: { amount: "paymentTooBig" } });
    expect(readSupplierPayment(form({ amount: "1500" }), 2, 150000).ok).toBe(
      true,
    );
  });

  it("an amount is needed, above 0", () => {
    for (const amount of ["", "0", "abc", "-5", "1.234"])
      expect(readSupplierPayment(form({ amount }), 2)).toEqual({
        ok: false,
        errors: { amount: "paymentAmountInvalid" },
      });
  });

  it("a method we know, and a short note", () => {
    for (const method of ["", "account", "toString"])
      expect(readSupplierPayment(form({ method }), 2)).toEqual({
        ok: false,
        errors: { method: "paymentMethodRequired" },
      });
    expect(readSupplierPayment(form({ note: "x".repeat(201) }), 2)).toEqual({
      ok: false,
      errors: { note: "paymentNoteTooLong" },
    });
  });

  it("a broken id is not a payment", () => {
    for (const field of ["id", "supplierId"])
      expect(readSupplierPayment(form({ [field]: "x" }), 2)).toEqual({
        ok: false,
        errors: { form: "generic" },
      });
  });
});
