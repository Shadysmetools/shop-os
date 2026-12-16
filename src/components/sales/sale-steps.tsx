"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { useSendOnce } from "@/components/app/use-send-once";
import { useHydrated } from "@/components/auth/use-hydrated";
import { Button } from "@/components/ui/button";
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
  names,
  children,
}: {
  shopId: string;
  id: string;
  type: SalesType;
  next: "confirm" | "invoice" | null;
  canCancel: boolean;
  quickSale?: boolean; // an invoice without an order (T-SAL-3)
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

  // After a cancel these buttons are gone, and the focus with them: move it to
  // the title, which says the new status.
  useEffect(
    () => () => {
      if (document.activeElement !== document.body) return;
      const title = document.querySelector<HTMLElement>("main h1");
      title?.setAttribute("tabindex", "-1");
      title?.focus({ preventScroll: true });
    },
    [],
  );

  function send(step: "confirm" | "invoice" | "cancel") {
    if (!canSend()) return;
    setAsking(false);
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", id);
    data.set("step", step);
    startTransition(() => action(data));
  }

  const off = pending || !ready;
  const question = t(`steps.cancelTitle.${quickSale ? "quickSale" : type}`);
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
              {t("steps.cancelYes")}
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
            <Button type="button" disabled={off} onClick={() => send(next)}>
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
              {t(`steps.cancel.${type}`)}
            </Button>
          )}
        </div>
      )}
      {state.formError && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`, {
            name: names[state.productId ?? ""] ?? "",
            available: state.available ?? 0,
          })}
        </p>
      )}
    </div>
  );
}
