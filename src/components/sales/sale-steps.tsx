"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { useSendOnce } from "@/components/app/use-send-once";
import { useHydrated } from "@/components/auth/use-hydrated";
import { useTitleFocus } from "@/components/sales/use-title-focus";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import { moveSaleAction, type StepFormState } from "@/lib/sales-actions";
import type { SalesType } from "@/lib/sales/sales-status";

const move = orNoAnswer(moveSaleAction, { formError: "noAnswerStep" });

// The buttons of a sales document (T-SAL-1): the next step, and Cancel with a
// question first. The page decides which ones show; the database refuses a
// step that isn't allowed, whatever is sent.
export function SaleSteps({
  shopId,
  id,
  type,
  next,
  canCancel,
  quickSale = false,
  waits = false,
  paid,
  over,
  names,
  children,
}: {
  shopId: string;
  id: string;
  type: SalesType;
  // ask: confirm, with a discount that the owner has to approve (T-SAL-5)
  next: "confirm" | "ask" | "invoice" | null;
  canCancel: boolean;
  quickSale?: boolean; // an invoice without an order (T-SAL-3)
  waits?: boolean; // an order that waits for the owner (T-SAL-5)
  paid?: string; // given back when the invoice is cancelled (T-SAL-4)
  // Over the credit limit (CON-6): canGoOn shows the button; the database
  // checks the role.
  over: { currency: string; locale: "ar" | "en"; canGoOn: boolean };
  names: Record<string, string>; // product id -> name, for "Only 6 available"
  children?: ReactNode; // the Edit link
}) {
  const t = useTranslations("Sales");
  const [state, action, pending] = useActionState<StepFormState, FormData>(
    move,
    {},
  );
  const canSend = useSendOnce(state);
  const ready = useHydrated();
  const [asking, setAsking] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);

  useTitleFocus(); // after a cancel these buttons are gone

  function send(step: "confirm" | "invoice" | "cancel", overLimitOk = false) {
    if (!canSend()) return;
    setAsking(false);
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", id);
    data.set("step", step);
    if (overLimitOk) data.set("overLimitOk", "yes");
    startTransition(() => action(data));
  }

  const off = pending || !ready;
  const question = [
    t(
      `steps.cancelTitle.${quickSale ? "quickSale" : waits ? "waiting" : type}`,
    ),
    paid && t("steps.giveBack", { amount: paid }),
  ]
    .filter(Boolean)
    .join(" ");
  const overLimit = state.formError === "overLimit" && !pending;
  return (
    <div className="flex flex-col gap-3">
      {next && (
        <p className="text-sm text-muted-foreground">
          {t(`steps.${next}Hint`)}
        </p>
      )}
      {asking ? (
        <div
          role="group"
          aria-label={question}
          className="flex flex-col items-start gap-3"
        >
          <p className="font-medium">{question}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="destructive"
              disabled={off}
              onClick={() => send("cancel")}
            >
              {t(waits ? "steps.takeBackYes" : "steps.cancelYes")}
            </Button>
            {/* The focus starts on the safe choice, and goes back. */}
            <Button
              type="button"
              variant="outline"
              autoFocus
              onClick={() => {
                setAsking(false);
                requestAnimationFrame(() => cancelButton.current?.focus());
              }}
            >
              {t("steps.keep")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {next && (
            <Button
              type="button"
              disabled={off}
              onClick={() => send(next === "ask" ? "confirm" : next)}
            >
              {t(`steps.${next}`)}
            </Button>
          )}
          {children}
          {canCancel && (
            <Button
              ref={cancelButton}
              type="button"
              variant="outline"
              disabled={off}
              onClick={() => setAsking(true)}
            >
              {t(`steps.cancel.${waits ? "waiting" : type}`)}
            </Button>
          )}
        </div>
      )}
      {state.formError && !pending && (
        <div role="alert" className="text-sm text-destructive">
          <p>
            {t(`errors.${state.formError}`, {
              name: names[state.productId ?? ""] ?? "",
              available: state.available ?? 0,
              amount: formatMoney(state.over ?? 0, over.currency, over.locale),
            })}
          </p>
          {overLimit && !over.canGoOn && <p>{t("errors.overLimitStep")}</p>}
        </div>
      )}
      {overLimit && over.canGoOn && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={off}
          onClick={() => send("invoice", true)}
        >
          {t("steps.anyway")}
        </Button>
      )}
    </div>
  );
}
