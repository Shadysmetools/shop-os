"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState } from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { useSendOnce } from "@/components/app/use-send-once";
import { useHydrated } from "@/components/auth/use-hydrated";
import { useTitleFocus } from "@/components/sales/use-title-focus";
import { Button } from "@/components/ui/button";
import { decideDiscountAction, type StepFormState } from "@/lib/sales-actions";

const decide = orNoAnswer(decideDiscountAction, { formError: "noAnswerStep" });

// Approve or Reject a discount over 20% (T-SAL-5): on the Approvals page and
// on the order. Only an owner sees it; the database checks that.
export function DecideDiscount({
  shopId,
  id,
  number,
  names,
}: {
  shopId: string;
  id: string; // the order
  number: string;
  names?: Record<string, string>; // product id -> name, if the page knows them
}) {
  const t = useTranslations("Sales");
  const [state, action, pending] = useActionState<StepFormState, FormData>(
    decide,
    {},
  );
  const canSend = useSendOnce(state);
  const ready = useHydrated();
  useTitleFocus();

  function send(answer: "approve" | "reject") {
    if (!canSend()) return;
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", id);
    data.set("answer", answer);
    startTransition(() => action(data));
  }

  const off = pending || !ready;
  const name = names?.[state.productId ?? ""];
  const error =
    state.formError === "notEnoughStock" && !name
      ? "notEnoughNow"
      : state.formError;
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={number} className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="h-11"
          disabled={off}
          onClick={() => send("approve")}
        >
          {t("approval.approve")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={off}
          onClick={() => send("reject")}
        >
          {t("approval.reject")}
        </Button>
      </div>
      {error && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`, {
            name: name ?? "",
            available: state.available ?? 0,
          })}
        </p>
      )}
    </div>
  );
}
