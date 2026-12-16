import type { PaymentInput } from "./sales-repository";

// T-SAL-4: the ways to pay, as strategies (ADR 0004): one small class each,
// and the code that takes a payment picks it from the map. To add one (a
// Paymob link): write its class, add it to `paymentStrategies`, and its name
// to messages/*.json under Sales.pay.methods.
//
// This is what the cashier sees while typing. The database checks the
// payments again (quick_sale, add_invoice_payment).

export type PayContext = { hasCustomer: boolean };

export interface PaymentMethod {
  /** It can be more than what is due. Goes last: it pays what's left. */
  readonly givesChange?: true;
  /** What is wrong (a key under Sales.errors), or null. */
  validate(amount: number, due: number, context: PayContext): string | null;
  /** What to save, or null: nothing was paid, the customer owes it. */
  record(amount: number, due: number): PaymentInput | null;
}

/** Nobody gets 10,000 EGP back: it was a barcode, scanned into the box. */
const MAX_CHANGE = 1_000_000;

export class CashPayment implements PaymentMethod {
  readonly givesChange = true;
  validate(received: number, due: number) {
    if (due === 0) return "paymentTooBig"; // the others already pay it all
    return received - due > MAX_CHANGE ? "changeTooBig" : null;
  }
  record(received: number, due: number): PaymentInput {
    return received > due
      ? { method: "cash", amount: due, received }
      : { method: "cash", amount: received };
  }
}

export class CardPayment implements PaymentMethod {
  validate(amount: number, due: number) {
    return amount > due ? "paymentTooBig" : null;
  }
  record(amount: number): PaymentInput {
    return { method: "card", amount };
  }
}

/** "On account" (آجل): it goes on the customer's balance. */
export class OnAccount implements PaymentMethod {
  validate(amount: number, due: number, { hasCustomer }: PayContext) {
    if (!hasCustomer) return "customerRequired";
    return amount > due ? "paymentTooBig" : null;
  }
  record() {
    return null;
  }
}

/** In the order the buttons show. */
export const paymentStrategies = {
  cash: new CashPayment(),
  card: new CardPayment(),
  account: new OnAccount(),
} satisfies Record<string, PaymentMethod>;
export type PayMethod = keyof typeof paymentStrategies;

export type PaymentPlan =
  | {
      ok: true;
      payments: PaymentInput[];
      onAccount: number;
      change: number;
      left: number; // above 0 only when paying a part
    }
  | { ok: false; error: string; method?: string; left: number };

/**
 * What was typed per method (piastres) → what to save. null = no amount
 * typed: with one method that means all of it. Everything must add up to
 * `due`, unless `partial` (paying a part of an invoice).
 */
export function planPayment(
  typed: Record<string, number | null>,
  due: number,
  { partial = false, ...context }: PayContext & { partial?: boolean },
  strategies: Record<string, PaymentMethod> = paymentStrategies,
): PaymentPlan {
  const only = Object.keys(typed).length === 1;
  const parts = Object.entries(typed)
    .map(([method, amount]) => ({
      method,
      amount: amount ?? (only ? due : 0),
      strategy: strategies[method],
    }))
    .filter((part) => part.amount > 0)
    .sort(
      (a, b) =>
        Number(a.strategy.givesChange ?? false) -
        Number(b.strategy.givesChange ?? false),
    );

  let left = due;
  let change = 0;
  const payments: PaymentInput[] = [];
  for (const { method, amount, strategy } of parts) {
    const error = strategy.validate(amount, left, context);
    if (error) return { ok: false, error, method, left };
    const payment = strategy.record(amount, left);
    if (payment) payments.push(payment);
    if (payment?.received) change += payment.received - payment.amount;
    left -= payment?.amount ?? amount;
  }
  if (left > 0 && !(partial && left < due))
    return { ok: false, error: "notAllPaid", left };
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  return { ok: true, payments, onAccount: due - left - paid, change, left };
}
