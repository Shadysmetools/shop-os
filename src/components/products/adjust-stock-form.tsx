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
import { Label } from "@/components/ui/label";
import { readStockForm } from "@/lib/stock/stock-form";
import { adjustStockAction, type StockFormState } from "@/lib/stock-actions";

const selectClass =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm";

// "Adjust stock" (T-INV-3, PRD 02): owners and managers. The quantity is
// always typed as a positive number; the reason gives the direction
// (damaged and lost take out, a stock count asks "add or remove").
// Checked here, again in the Server Action, then by the database.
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
  // Which reason is picked: a stock count also asks "add or remove".
  const [reason, setReason] = useState("");
  // Old server errors hide while saving again.
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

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
    const read = readStockForm(data);
    if (!read.ok) {
      setClientErrors(read.errors);
      return;
    }
    setClientErrors(null);
    startTransition(() => formAction(data));
  }

  const reasons = hasMovements
    ? (["count", "damaged", "lost"] as const)
    : (["opening", "count", "damaged", "lost"] as const);

  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      onReset={() => setReason("")}
      noValidate
      className="flex flex-col gap-4"
      aria-labelledby="adjust-stock-title"
    >
      <h2 id="adjust-stock-title" className="text-lg font-semibold">
        {t("adjust.title")}
      </h2>
      <input type="hidden" name="productId" value={productId} />

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reason">{t("adjust.reason")}</Label>
        <select
          id="reason"
          name="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={errors.reason ? "reason-error" : undefined}
          className={selectClass}
        >
          <option value="" disabled>
            {t("adjust.reasonPick")}
          </option>
          {reasons.map((r) => (
            <option key={r} value={r}>
              {t(`adjust.${r}`)}
            </option>
          ))}
        </select>
        {errors.reason && (
          <p id="reason-error" className="text-sm text-destructive">
            {err("reason")}
          </p>
        )}
      </div>

      {reason === "count" && (
        <fieldset
          className="flex flex-col gap-1.5"
          aria-invalid={errors.direction ? true : undefined}
          aria-describedby={errors.direction ? "direction-error" : undefined}
          tabIndex={errors.direction ? -1 : undefined}
        >
          <legend className="mb-1.5 text-sm font-medium">
            {t("adjust.direction")}
          </legend>
          <div className="flex gap-4">
            {(["add", "remove"] as const).map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <input type="radio" name="direction" value={d} />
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
      )}

      <FormField
        name="qty"
        label={t("adjust.qty")}
        inputMode="decimal"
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

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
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
