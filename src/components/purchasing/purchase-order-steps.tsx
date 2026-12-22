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
import {
  movePurchaseOrderAction,
  type PurchaseStepState,
} from "@/lib/purchase-actions";

const move = orNoAnswer(movePurchaseOrderAction, {
  formError: "noAnswerStep",
});

// The buttons of a purchase order (T-PUR-1): Mark sent, and Cancel with a
// question first. The page decides which ones show; the database refuses a
// move that isn't allowed, whatever is sent.
export function PurchaseOrderSteps({
  shopId,
  id,
  canSend: canMarkSent,
  canCancel,
  children,
}: {
  shopId: string;
  id: string;
  canSend: boolean;
  canCancel: boolean;
  children?: ReactNode; // Edit, Share
}) {
  const t = useTranslations("Purchases");
  const [state, action, pending] = useActionState<PurchaseStepState, FormData>(
    move,
    {},
  );
  const canSend = useSendOnce(state);
  const ready = useHydrated();
  const [asking, setAsking] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);

  useTitleFocus(); // after a move some buttons are gone

  function send(step: "send" | "cancel") {
    if (!canSend()) return;
    setAsking(false);
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", id);
    data.set("step", step);
    startTransition(() => action(data));
  }

  const off = pending || !ready;
  return (
    <div className="flex flex-col gap-3">
      {asking ? (
        <div
          role="group"
          aria-label={t("steps.cancelQuestion")}
          className="flex flex-col items-start gap-3"
        >
          <p className="font-medium">{t("steps.cancelQuestion")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="destructive"
              disabled={off}
              onClick={() => send("cancel")}
            >
              {t("steps.cancelYes")}
            </Button>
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
          {canMarkSent && (
            <Button type="button" disabled={off} onClick={() => send("send")}>
              {t("steps.send")}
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
              {t("steps.cancel")}
            </Button>
          )}
        </div>
      )}
      {state.formError && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
    </div>
  );
}
