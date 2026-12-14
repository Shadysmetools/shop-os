"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { choiceClass } from "@/components/app/choice-class";
import { SaveBar } from "@/components/app/save-bar";
import { useSafeActionState } from "@/components/app/use-safe-action-state";
import { FormField } from "@/components/auth/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  saveOpeningBalanceAction,
  type ContactFormState,
} from "@/lib/contact-actions";
import {
  openingDirections,
  readOpeningForm,
  type OpeningDirection,
} from "@/lib/contacts/ledger/opening-form";
import { cn } from "@/lib/utils";

// "Opening balance" (T-CON-4): what was owed before Shop OS, copied from the
// notebook. Owners and managers. The same form fixes it later. Checked here,
// again by the Server Action, then by the database.
export function OpeningBalanceForm({
  contactId,
  shopId,
  direction,
  amount,
  before,
  decimals,
}: {
  contactId: string;
  shopId: string;
  direction: OpeningDirection | null; // picked at first; null = must choose
  amount: string; // what the box shows at first
  before: number | null; // the opening balance now; null = never set
  decimals: number;
}) {
  const t = useTranslations("Contacts");
  const { state, send, early, pending } = useSafeActionState<ContactFormState>(
    saveOpeningBalanceAction,
    ({ values }) => ({ formError: "noAnswerCheck", values }),
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  // While saving, hide the last answer's errors: they may already be fixed.
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  // Move to the first wrong field.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [clientErrors, state]);

  // By hand, so what was typed stays after an error. (action= is for a tap
  // before the page is ready, T-ACC-17.)
  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = readOpeningForm(data, decimals);
    if (!read.ok) {
      setClientErrors(read.errors);
      return;
    }
    setClientErrors(null);
    startTransition(() => send(data));
  }

  return (
    <form
      ref={form}
      action={early}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
    >
      {/* The shop this page was opened for (T-ACC-15). */}
      <input type="hidden" name="shopId" value={shopId} />
      <input type="hidden" name="id" value={contactId} />
      <input
        type="hidden"
        name="before"
        value={state.values?.before ?? before ?? ""}
      />

      {/* radiogroup: a group screen readers can call invalid. */}
      <fieldset
        role="radiogroup"
        className="flex flex-col gap-1.5"
        aria-invalid={errors.direction ? true : undefined}
        aria-describedby={errors.direction ? "direction-error" : undefined}
        tabIndex={errors.direction ? -1 : undefined}
      >
        <legend className="mb-1.5 text-sm font-medium">
          {t("opening.direction")}
        </legend>
        <div className="grid grid-cols-2 gap-3">
          {openingDirections.map((d) => (
            <label key={d} className={cn(choiceClass, "min-h-14 px-2")}>
              <input
                type="radio"
                name="direction"
                value={d}
                defaultChecked={(state.values?.direction ?? direction) === d}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {t(`balance.${d}`)}
            </label>
          ))}
        </div>
        {errors.direction && (
          <p id="direction-error" className="text-sm text-destructive">
            {err("direction")}
          </p>
        )}
      </fieldset>

      <FormField
        name="amount"
        label={t("opening.amount")}
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        maxLength={20}
        className="h-12 text-lg"
        defaultValue={state.values?.amount ?? amount}
        error={err("amount")}
      />

      {state.formError && !clientErrors && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      <SaveBar>
        <Button
          type="submit"
          disabled={pending}
          className="h-12 flex-1 md:h-10 md:flex-none"
        >
          {t("form.save")}
        </Button>
        <Link
          href={`/app/contacts/${contactId}`}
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
