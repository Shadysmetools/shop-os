import { z } from "zod";

import { parseMoney } from "@/lib/pricing";
import type { PaymentMethod } from "@/lib/sales/payment-methods";
import type { PaymentInput } from "@/lib/sales/sales-repository";

import type { SupplierPaymentInput } from "./supplier-accounts";

// T-PUR-4: the ways to pay a supplier, with the PaymentMethod strategies of
// T-SAL-4, and the "Pay supplier" form. The form is read in the browser and
// again in the Server Action; the database function pay_supplier is the real
// check. Errors are keys under Contacts.errors in messages/*.json.

/** Just the amount: unlike a customer's cash, no change comes back. */
class ExactPayment implements PaymentMethod {
  constructor(private readonly method: PaymentInput["method"]) {}
  validate(amount: number, due: number) {
    return amount > due ? "paymentTooBig" : null;
  }
  record(amount: number): PaymentInput {
    return { method: this.method, amount };
  }
}

/** In the order the buttons show. */
export const supplierPaymentStrategies = {
  cash: new ExactPayment("cash"),
  bank: new ExactPayment("bank"),
  wallet: new ExactPayment("wallet"),
} satisfies Record<string, PaymentMethod>;
export type SupplierPaymentMethod = keyof typeof supplierPaymentStrategies;
export const supplierPaymentMethods = Object.keys(
  supplierPaymentStrategies,
) as SupplierPaymentMethod[];

const ids = z.object({ id: z.uuid(), supplierId: z.uuid() });

/** `owed`: what we owe them (piastres), when the page knows it. */
export function readSupplierPayment(
  formData: FormData,
  decimals: number,
  owed = Infinity,
):
  | { ok: true; input: SupplierPaymentInput }
  | { ok: false; errors: Record<string, string> } {
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  const parsed = ids.safeParse({
    id: text("id"),
    supplierId: text("supplierId"),
  });
  if (!parsed.success) return { ok: false, errors: { form: "generic" } };

  const errors: Record<string, string> = {};
  const method = supplierPaymentMethods.find((m) => m === text("method"));
  if (!method) errors.method = "paymentMethodRequired";
  const amount = parseMoney(text("amount"), decimals);
  if (!amount) errors.amount = "paymentAmountInvalid";
  else if (method) {
    const wrong = supplierPaymentStrategies[method].validate(amount, owed);
    if (wrong) errors.amount = wrong;
  }
  const note = text("note");
  if (note.length > 200) errors.note = "paymentNoteTooLong";

  if (!method || !amount || Object.keys(errors).length > 0)
    return { ok: false, errors };
  return {
    ok: true,
    input: { ...parsed.data, method, amount, note: note || null },
  };
}
