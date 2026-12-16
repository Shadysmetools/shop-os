"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";

import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { parseMoney } from "@/lib/pricing";
import type { PaymentPlan, PayMethod } from "@/lib/sales/payment-methods";
import { MAX_SALES_TOTAL } from "@/lib/sales/sales-repository";

/** What the cashier chose and typed. "split": more than one method. */
export type Pay = {
  mode: PayMethod | "split";
  typed: Partial<Record<PayMethod, string>>;
};
export const payCash: Pay = { mode: "cash", typed: {} };

/** For planPayment: piastres per method, null = left empty. Or null if a box
 * doesn't hold an amount (a barcode scanned into it isn't one either). */
export function readPay({ mode, typed }: Pay, decimals: number) {
  const methods =
    mode === "split" ? (Object.keys(typed) as PayMethod[]) : [mode];
  const amounts: Record<string, number | null> = {};
  for (const method of methods) {
    const text = typed[method]?.trim() ?? "";
    const amount = text ? parseMoney(text, decimals) : null;
    if (text && (amount === null || amount > MAX_SALES_TOTAL)) return null;
    amounts[method] = amount;
  }
  // "Split" with one box filled in is not "all of it in that one".
  if (mode === "split") return { cash: null, card: null, ...amounts };
  return amounts;
}

// How they pay (T-SAL-4): the methods as buttons, the amount boxes, and the
// change or what is left. The quick sale and an invoice both use it.
export function PaymentFields({
  methods,
  split = false,
  partial = false,
  pay,
  onChange,
  onDone,
  plan,
  money,
  children,
}: {
  methods: PayMethod[];
  split?: boolean; // offer to pay with more than one
  partial?: boolean; // a part is fine, so every method has a box
  pay: Pay;
  onChange: (pay: Pay) => void;
  onDone: () => void; // go to the button that takes the payment
  plan: PaymentPlan | null; // null: a box doesn't hold an amount
  money: (amount: number) => string;
  children?: ReactNode; // who owes it
}) {
  const t = useTranslations("Sales.pay");
  const { mode, typed } = pay;
  const boxes =
    mode === "split" ? methods : mode === "cash" || partial ? [mode] : [];
  const wrong = plan === null;
  const something = Object.values(typed).some((text) => text?.trim());

  // Another method was chosen: go to what it needs.
  const root = useRef<HTMLDivElement>(null);
  const before = useRef(mode);
  useEffect(() => {
    if (before.current === mode) return;
    before.current = mode;
    const first =
      mode === "split" || mode === "account"
        ? root.current?.querySelector("input")
        : null;
    if (first) first.focus();
    else onDone();
  });

  return (
    <div ref={root} data-payment className="flex flex-col gap-4">
      <div
        role="group"
        aria-label={t("how")}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {[...methods, ...(split ? (["split"] as const) : [])].map((one) => (
          <Button
            key={one}
            type="button"
            variant={one === mode ? "secondary" : "outline"}
            aria-pressed={one === mode}
            className="h-12 aria-pressed:border-primary aria-pressed:font-bold"
            onClick={() => one !== mode && onChange({ mode: one, typed: {} })}
          >
            {t(one === "split" ? "split" : `methods.${one}`)}
          </Button>
        ))}
      </div>
      {boxes.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          {boxes.map((method) => (
            <FormField
              key={method}
              name={`pay-${method}`}
              label={t(
                mode === "split"
                  ? `methods.${method}`
                  : method === "cash"
                    ? "received"
                    : "amount",
              )}
              error={
                wrong && typed[method]?.trim() ? t("amountInvalid") : undefined
              }
              inputMode="decimal"
              dir="ltr"
              autoComplete="off"
              maxLength={20}
              value={typed[method] ?? ""}
              onChange={(event) =>
                onChange({
                  mode,
                  typed: { ...typed, [method]: event.target.value },
                })
              }
              onKeyDown={(event) => {
                // Enter never takes the money from here: first the change is
                // seen. (And a scanner ends with Enter.)
                if (event.key !== "Enter" || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                onDone();
              }}
            />
          ))}
        </div>
      )}
      {mode === "cash" && !something && (
        <p className="-mt-2 text-sm text-muted-foreground">{t("exact")}</p>
      )}
      {children}
      <p
        role="status"
        className="text-lg font-semibold tabular-nums empty:hidden"
      >
        {plan?.ok && plan.change > 0
          ? t("change", { amount: money(plan.change) })
          : plan && something && leftAfter(plan) > 0
            ? t("left", { amount: money(leftAfter(plan)) })
            : null}
      </p>
    </div>
  );
}

const leftAfter = (plan: PaymentPlan) =>
  plan.ok ? plan.left : plan.error === "notAllPaid" ? plan.left : 0;
