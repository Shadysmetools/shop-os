"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { useSendOnce } from "@/components/app/use-send-once";
import { useHydrated } from "@/components/auth/use-hydrated";
import {
  payCash,
  PaymentFields,
  readPay,
} from "@/components/sales/payment-fields";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import { moneyDecimals } from "@/lib/pricing";
import { addPaymentAction, type PaymentFormState } from "@/lib/sales-actions";
import { planPayment } from "@/lib/sales/payment-methods";

const save = orNoAnswer(addPaymentAction, { formError: "noAnswer" });

// The customer pays an invoice, or a part of it (T-SAL-4). One payment at a
// time; cash and card together are two. The page gives it a new `key` after
// each payment, so the next one starts empty and with its own id.
export function TakePayment({
  shopId,
  invoiceId,
  left,
  currency,
  locale,
}: {
  shopId: string;
  invoiceId: string;
  left: number; // piastres
  currency: string;
  locale: "ar" | "en";
}) {
  const t = useTranslations("Sales");
  const ready = useHydrated();
  const [pay, setPay] = useState(payCash);
  const [clientError, setClientError] = useState<string | null>(null);
  const [state, action, pending] = useActionState<PaymentFormState, FormData>(
    save,
    {},
  );
  const canSend = useSendOnce(state);
  // Made once: trying again after a lost answer saves the same payment.
  const id = useRef<string>(undefined);
  const button = useRef<HTMLButtonElement>(null);

  // Saved: this form is replaced, and the focus with it. Back to the title.
  useEffect(
    () => () => {
      if (document.activeElement !== document.body) return;
      const title = document.querySelector<HTMLElement>("#payment");
      title?.setAttribute("tabindex", "-1");
      title?.focus({ preventScroll: true });
    },
    [],
  );

  const money = (amount: number) => formatMoney(amount, currency, locale);
  const typed = readPay(pay, moneyDecimals(currency));
  const plan =
    typed && planPayment(typed, left, { hasCustomer: true, partial: true });
  // The payment may be saved, and only the answer got lost: nothing may
  // change until we know.
  const unsure =
    !pending && ["noAnswer", "generic"].includes(state.formError ?? "");

  function send() {
    if (!plan) return setClientError("amountInvalid");
    if (!plan.ok) return setClientError(plan.error);
    if (!ready || !canSend()) return;
    setClientError(null);
    const data = new FormData();
    data.set("shopId", shopId);
    data.set(
      "payment",
      JSON.stringify({
        id: (id.current ??= crypto.randomUUID()),
        invoiceId,
        ...plan.payments[0],
      }),
    );
    startTransition(() => action(data));
  }

  const error = clientError ?? (pending ? undefined : state.formError);
  return (
    <div className="flex flex-col gap-4 border-t pt-4">
      <fieldset disabled={pending || unsure} className="min-w-0">
        <PaymentFields
          methods={["cash", "card"]}
          partial
          pay={pay}
          onChange={(next) => {
            setPay(next);
            setClientError("");
          }}
          onDone={() => button.current?.focus()}
          plan={plan}
          money={money}
        />
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {unsure
            ? t("errors.unsurePayment")
            : error === "amountInvalid"
              ? t("pay.amountInvalid")
              : t(`errors.${error}`, { left: money(left) })}
        </p>
      )}
      <Button
        ref={button}
        type="button"
        className="h-12 self-start px-6"
        aria-disabled={pending}
        disabled={!ready}
        onClick={send}
      >
        {pending
          ? t("quick.saving")
          : unsure
            ? t("quick.again")
            : t("pay.save")}
      </Button>
    </div>
  );
}
