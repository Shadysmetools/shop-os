"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { readStockForm, reasonsFor } from "@/lib/stock/stock-form";
import { cn } from "@/lib/utils";
import { adjustStockAction, type StockFormState } from "@/lib/stock-actions";

// A radio that looks like a button: the real radio is invisible and covers
// its label (so a tap hits it; still a radio for keyboards and screen
// readers). The label shows it's picked and the focus ring.
const choiceClass =
  "relative flex cursor-pointer items-center justify-center rounded-lg border border-input text-center font-medium has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50";

// "Adjust stock" (T-INV-3, PRD 02): owners and managers. The quantity is
// always typed as a positive number. T-UX-4: big "Add" / "Remove" first,
// then the reasons that fit as chips (opening and count add; count,
// damaged and lost remove). Checked here, again in the Server Action
// (a reason that doesn't fit is refused), then by the database.
export function AdjustStockForm({
  productId,
  hasMovements,
}: {
  productId: string;
  hasMovements: boolean; // opening stock only while there is none
}) {
  const t = useTranslations("Stock");
  const [state, formAction, pending] = useActionState<StockFormState, FormData>(
    adjustStockAction,
    {},
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  // Add or remove first; it decides which reasons show.
  const [direction, setDirection] = useState<"" | "add" | "remove">("");
  const [reason, setReason] = useState("");
  // Old server errors hide while saving again.
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;
  // Fixing a field (picking add/remove or a reason) hides its error at
  // once; the others stay until the next Save.
  const clearError = (field: string) => {
    if (!errors[field]) return;
    setClientErrors(
      Object.fromEntries(
        Object.entries(errors).filter(([key]) => key !== field),
      ),
    );
  };

  // After a save, empty the form for the next change. Only then: after an
  // error, what you typed stays.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.saved) form.current?.reset(); // onReset below clears the reason
  }, [state]);

  // On an error, move to the first wrong field (on a phone it may be
  // off-screen).
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [clientErrors, state]);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    // The form always asks "add or remove" first.
    if (!direction) {
      setClientErrors({ direction: "directionRequired" });
      return;
    }
    const read = readStockForm(data);
    if (!read.ok) {
      setClientErrors(read.errors);
      return;
    }
    setClientErrors(null);
    startTransition(() => formAction(data));
  }

  const reasons = direction ? reasonsFor(direction, hasMovements) : [];

  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      onReset={() => {
        setDirection("");
        setReason("");
      }}
      noValidate
      className="flex flex-col gap-4"
      aria-labelledby="adjust-stock-title"
    >
      <h2 id="adjust-stock-title" className="text-lg font-semibold">
        {t("adjust.title")}
      </h2>
      <input type="hidden" name="productId" value={productId} />

      {/* radiogroup: a group screen readers can call invalid. */}
      <fieldset
        role="radiogroup"
        className="flex flex-col gap-1.5"
        aria-invalid={errors.direction ? true : undefined}
        aria-describedby={errors.direction ? "direction-error" : undefined}
        tabIndex={errors.direction ? -1 : undefined}
      >
        <legend className="sr-only">{t("adjust.direction")}</legend>
        <div className="grid grid-cols-2 gap-3">
          {(["add", "remove"] as const).map((d) => (
            <label key={d} className={cn(choiceClass, "h-14 gap-2 text-lg")}>
              <input
                type="radio"
                name="direction"
                value={d}
                checked={direction === d}
                onChange={() => {
                  setDirection(d);
                  clearError("direction");
                  // A reason that doesn't fit the new direction is cleared.
                  if (!reasonsFor(d, hasMovements).includes(reason as never))
                    setReason("");
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              <span aria-hidden="true">{d === "add" ? "+" : "−"}</span>
              {t(`adjust.${d}`)}
            </label>
          ))}
        </div>
        {errors.direction && (
          <p id="direction-error" className="text-sm text-destructive">
            {err("direction")}
          </p>
        )}
      </fieldset>

      {direction && (
        <fieldset
          role="radiogroup"
          className="flex flex-col gap-1.5"
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={errors.reason ? "reason-error" : undefined}
          tabIndex={errors.reason ? -1 : undefined}
        >
          <legend className="mb-1.5 text-sm font-medium">
            {t("adjust.reason")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {reasons.map((r) => (
              <label
                key={r}
                className={cn(choiceClass, "min-h-11 rounded-full px-4")}
              >
                <input
                  type="radio"
                  name="reason"
                  value={r}
                  checked={reason === r}
                  onChange={() => {
                    setReason(r);
                    clearError("reason");
                  }}
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
                {t(`adjust.${r}`)}
              </label>
            ))}
          </div>
          {errors.reason && (
            <p id="reason-error" className="text-sm text-destructive">
              {err("reason")}
            </p>
          )}
        </fieldset>
      )}

      <FormField
        name="qty"
        label={t("adjust.qty")}
        dir="ltr"
        inputMode="decimal"
        enterKeyHint="done"
        className="h-12 text-lg"
        autoComplete="off"
        maxLength={20}
        error={err("qty")}
      />
      <FormField
        name="note"
        label={t("adjust.note")}
        autoComplete="off"
        maxLength={200}
        error={err("note")}
      />

      <div className="flex flex-col gap-2">
        <Button
          type="submit"
          disabled={pending}
          className="h-12 w-full text-base"
        >
          {t("adjust.save")}
        </Button>
        {/* Always mounted, so screen readers announce the text when it
            appears. */}
        <p role="status" className="text-sm">
          {state.saved && !pending && !clientErrors ? t("adjust.saved") : ""}
        </p>
      </div>
      {state.formError && !pending && !clientErrors && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
    </form>
  );
}
