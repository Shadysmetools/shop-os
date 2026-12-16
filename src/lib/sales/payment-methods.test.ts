import { describe, expect, it } from "vitest";

import {
  CardPayment,
  CashPayment,
  OnAccount,
  planPayment,
  type PaymentMethod,
} from "./payment-methods";

// T-SAL-4: one strategy per way to pay (ADR 0004). First each one alone.
const walkIn = { hasCustomer: false };
const customer = { hasCustomer: true };

describe("cash", () => {
  const cash = new CashPayment();
  it("1,100 for 1,000: 1,000 stays in the shop, 100 is change", () => {
    expect(cash.validate(110000, 100000)).toBeNull();
    expect(cash.record(110000, 100000)).toEqual({
      method: "cash",
      amount: 100000,
      received: 110000,
    });
  });
  it("a barcode scanned into the box is not money: too much change", () => {
    expect(cash.validate(1234567000, 15000)).toBe("changeTooBig");
    expect(cash.validate(1015000, 15000)).toBeNull(); // 10,000 EGP change
    expect(cash.validate(1015001, 15000)).toBe("changeTooBig");
  });
  it("exact or less: no change", () => {
    expect(cash.record(60000, 100000)).toEqual({
      method: "cash",
      amount: 60000,
    });
  });
});

describe("card", () => {
  const card = new CardPayment();
  it("takes a part or all of it, never more", () => {
    expect(card.record(40000)).toEqual({ method: "card", amount: 40000 });
    expect(card.validate(100000, 100000)).toBeNull();
    expect(card.validate(100001, 100000)).toBe("paymentTooBig");
  });
});

describe("on account", () => {
  const account = new OnAccount();
  it("needs a customer, and is not a payment: they owe it", () => {
    expect(account.validate(500, 1000, walkIn)).toBe("customerRequired");
    expect(account.validate(500, 1000, customer)).toBeNull();
    expect(account.validate(1001, 1000, customer)).toBe("paymentTooBig");
    expect(account.record()).toBeNull();
  });
});

describe("planPayment", () => {
  const plan = (
    typed: Record<string, number | null>,
    context: { hasCustomer: boolean; partial?: boolean } = walkIn,
  ) => planPayment(typed, 100000, context);

  it("split: 600 cash and 400 card", () => {
    expect(plan({ cash: 60000, card: 40000 })).toEqual({
      ok: true,
      payments: [
        { method: "card", amount: 40000 },
        { method: "cash", amount: 60000 },
      ],
      onAccount: 0,
      change: 0,
      left: 0,
    });
  });

  it("split with change: the cash pays what the others left", () => {
    expect(plan({ cash: 70000, card: 40000 })).toMatchObject({
      payments: [
        { method: "card", amount: 40000 },
        { method: "cash", amount: 60000, received: 70000 },
      ],
      change: 10000,
    });
  });

  it("600 cash and 400 on account: one payment, 400 owed", () => {
    expect(plan({ cash: 60000, account: 40000 }, customer)).toEqual({
      ok: true,
      payments: [{ method: "cash", amount: 60000 }],
      onAccount: 40000,
      change: 0,
      left: 0,
    });
    expect(plan({ cash: 60000, account: 40000 })).toEqual({
      ok: false,
      error: "customerRequired",
      method: "account",
      left: 100000,
    });
  });

  it("one method without an amount pays everything", () => {
    expect(plan({ cash: null })).toMatchObject({
      payments: [{ method: "cash", amount: 100000 }],
    });
    expect(plan({ card: null })).toMatchObject({
      payments: [{ method: "card", amount: 100000 }],
    });
    expect(plan({ account: null }, customer)).toMatchObject({
      payments: [],
      onAccount: 100000,
    });
  });

  it("says what is still left to pay, unless a part is fine", () => {
    expect(plan({ cash: 30000 })).toEqual({
      ok: false,
      error: "notAllPaid",
      left: 70000,
    });
    expect(plan({ cash: null, card: null })).toMatchObject({
      error: "notAllPaid",
      left: 100000,
    });
    expect(plan({ cash: 30000 }, { ...walkIn, partial: true })).toMatchObject({
      ok: true,
      payments: [{ method: "cash", amount: 30000 }],
      left: 70000,
    });
  });

  it("more than the total on a card: refused, also next to cash", () => {
    expect(plan({ cash: 1, card: 100001 })).toMatchObject({
      ok: false,
      error: "paymentTooBig",
      method: "card",
    });
    // Cash that isn't needed at all would be written down as nothing.
    expect(plan({ cash: 5000, card: 100000 })).toMatchObject({
      ok: false,
      error: "paymentTooBig",
      method: "cash",
    });
  });

  it("a free sale needs no payment", () => {
    expect(planPayment({ cash: null }, 0, walkIn)).toEqual({
      ok: true,
      payments: [],
      onAccount: 0,
      change: 0,
      left: 0,
    });
  });

  it("a new method is one new class, nothing else changes", () => {
    class LinkPayment implements PaymentMethod {
      validate = (amount: number, due: number) =>
        amount < 500 ? "linkTooSmall" : amount > due ? "paymentTooBig" : null;
      record = (amount: number) => ({ method: "link" as const, amount });
    }
    const methods = { link: new LinkPayment(), cash: new CashPayment() };
    expect(
      planPayment({ link: 40000, cash: 60000 }, 100000, walkIn, methods),
    ).toMatchObject({
      ok: true,
      payments: [
        { method: "link", amount: 40000 },
        { method: "cash", amount: 60000 },
      ],
    });
    expect(
      planPayment({ link: 1, cash: null }, 100000, walkIn, methods),
    ).toMatchObject({ error: "linkTooSmall" });
  });
});
