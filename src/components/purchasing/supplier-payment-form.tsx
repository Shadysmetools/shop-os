"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { choiceClass } from "@/components/app/choice-class";
import { orNoAnswer } from "@/components/app/or-no-answer";
import { SaveBar } from "@/components/app/save-bar";
import { useSendOnce } from "@/components/app/use-send-once";
import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  paySupplierAction,
  type SupplierPaymentState,
} from "@/lib/purchase-actions";
import {
  readSupplierPayment,
  supplierPaymentMethods,
} from "@/lib/purchasing/supplier-payment";
import { cn } from "@/lib/utils";

// After a lost answer, saving again is safe: same id, so one payment.
const save = orNoAnswer(paySupplierAction, { formError: "noAnswer" });

// T-PUR-4: a payment to a supplier: how, how much and a note. Checked here,
// again by the Server Action, then by the database.
export function SupplierPaymentForm({
  supplierId,
  shopId,
  owed,
  decimals,
}: {
  supplierId: string;
  shopId: string;
  owed: number; // piastres
  decimals: number;
}) {
  const t = useTranslations("Contacts");
  const tMethods = useTranslations("Sales.pay.methods");
  const [state, formAction, pending] = useActionState<
    SupplierPaymentState,
    FormData
  >(save, {});
  const canSend = useSendOnce(state);
  const ready = useHydrated();
  // Made here, not by the page: coming Back to it is a new payment.
  const id = useRef<string>(undefined);
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  // While saving, hide the last answer's errors: they may already be fixed.
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;
  const formError =
    errors.form ?? (clientErrors || pending ? undefined : state.formError);

  // Move to the first wrong field.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [clientErrors, state]);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    data.set("id", (id.current ??= crypto.randomUUID()));
    const read = readSupplierPayment(data, decimals, owed);
    if (!read.ok) return setClientErrors(read.errors);
    if (!canSend()) return;
    setClientErrors(null);
    startTransition(() => formAction(data));
  }

  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="shopId" value={shopId} />
      <input type="hidden" name="supplierId" value={supplierId} />
      <FormField
        name="amount"
        label={t("pay.amount")}
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        maxLength={20}
        className="h-12 text-lg"
        readOnly={!ready}
        // A scanner sends Enter: it must never take money.
        onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        error={err("amount")}
      />
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">{t("pay.how")}</legend>
        <div className="grid grid-cols-3 gap-3">
          {supplierPaymentMethods.map((method, i) => (
            <label key={method} className={cn(choiceClass, "min-h-14 px-2")}>
              <input
                type="radio"
                name="method"
                value={method}
                defaultChecked={i === 0}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {tMethods(method)}
            </label>
          ))}
        </div>
        {errors.method && (
          <p className="text-sm text-destructive">{err("method")}</p>
        )}
      </fieldset>
      <FormField
        name="note"
        label={t("pay.note")}
        hint={t("pay.noteHint")}
        autoComplete="off"
        maxLength={200}
        readOnly={!ready}
        error={err("note")}
      />

      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${formError}`)}
        </p>
      )}
      <SaveBar>
        <Button
          type="submit"
          disabled={pending || !ready}
          className="h-12 flex-1 md:h-10 md:flex-none"
        >
          {t("pay.save")}
        </Button>
        <Link
          href={`/app/contacts/${supplierId}`}
          className={buttonVariants({
            variant: "outline",
            className: "h-12 md:h-10",
          })}
        >
          {t("form.cancel")}
        </Link>
      </SaveBar>
    </form>
  );
}
