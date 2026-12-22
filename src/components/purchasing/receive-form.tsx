"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type SubmitEvent,
} from "react";

import { cardClass } from "@/components/app/page-layout";
import { orNoAnswer } from "@/components/app/or-no-answer";
import { SaveBar } from "@/components/app/save-bar";
import { useSendOnce } from "@/components/app/use-send-once";
import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatQty } from "@/lib/format-stock";
import { moneyDecimals, toMoneyInput } from "@/lib/pricing";
import {
  receivePurchaseOrderAction,
  type PurchaseFormState,
} from "@/lib/purchase-actions";
import { readCost } from "@/lib/purchasing/purchase-form";
import type { PurchaseOrder } from "@/lib/purchasing/purchase-repository";
import { overReceived, readReceipt } from "@/lib/purchasing/receipt-form";
import { productName } from "@/lib/sales/product-name";
import { parseQuantity } from "@/lib/products/product-form";
import { readQty } from "@/lib/sales/quotation-form";

// After a lost answer, saving again is safe: same id, so one delivery.
const save = orNoAnswer(receivePurchaseOrderAction, { formError: "noAnswer" });

// T-PUR-2: what really arrived on one delivery. Each line starts with the
// rest of the order and its cost; change what differs. More than the rest
// asks first, and needs a note saying why.
export function ReceiveForm({
  order,
  shopId,
  currency,
  locale,
}: {
  order: PurchaseOrder;
  shopId: string;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = useTranslations("Purchases");
  const [state, formAction, pending] = useActionState<
    PurchaseFormState,
    FormData
  >(save, {});
  const canSend = useSendOnce(state);
  const ready = useHydrated();
  const id = useRef<string>(undefined);
  const decimals = moneyDecimals(currency);

  const left = (line: PurchaseOrder["lines"][number]) =>
    Math.max(0, Math.round((line.qty - line.qtyReceived) * 1000) / 1000);
  const [rows, setRows] = useState(() =>
    order.lines.map((line) => ({
      productId: line.productId,
      qty: left(line) > 0 ? String(left(line)) : "",
      cost: toMoneyInput(line.unitCost, decimals),
    })),
  );
  const [note, setNote] = useState("");
  // The lines over the rest that the person said yes to.
  const [question, setQuestion] = useState<{
    productId: string;
    name: string;
    left: string;
  } | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // The question gets the focus, so a phone shows it and a screen reader
  // reads it.
  useEffect(() => {
    if (question) dialog.current?.focus();
  }, [question]);
  const focus = (id: string) =>
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  const [agreed, setAgreed] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  // Empty or 0: nothing of it came this time.
  const nothing = (text: string) => parseQuantity(text) === 0;
  const qtys = rows.map((row, i) =>
    nothing(row.qty) ? null : readQty(row.qty, order.lines[i].unit),
  );
  const costs = rows.map((row) => readCost(row.cost, decimals));

  const noEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter") event.preventDefault();
  };
  function edit(productId: string, changes: { qty?: string; cost?: string }) {
    setRows((now) =>
      now.map((r) => (r.productId === productId ? { ...r, ...changes } : r)),
    );
    setAgreed(false);
    setQuestion(null);
    setClientError(null);
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const sent = [];
    for (const [i, row] of rows.entries()) {
      const qty = qtys[i];
      if (qty === null) continue;
      const cost = costs[i];
      if (!qty.ok || !cost.ok) return setClientError("fixLines");
      sent.push({
        productId: row.productId,
        qty: qty.qty,
        unitCost: cost.cost,
      });
    }
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", (id.current ??= crypto.randomUUID()));
    data.set("poId", order.id);
    data.set("lines", JSON.stringify(sent));
    data.set("note", note);
    const checked = readReceipt(data);
    if (!checked.ok) return setClientError(checked.error);

    const over = overReceived(order.lines, sent);
    if (over.length > 0 && !agreed) {
      const first = over[0];
      const line = order.lines.find((l) => l.productId === first.productId)!;
      const unit = t(`units.${line.unit}`);
      return setQuestion({
        productId: first.productId,
        name: productName(line, locale),
        left: `${formatQty(first.left, locale, false)} ${unit}`,
      });
    }
    if (over.length > 0 && !checked.input.note) {
      setClientError("noteRequired");
      return focus("note");
    }
    if (!canSend()) return;
    setClientError(null);
    startTransition(() => formAction(data));
  }

  const error =
    clientError === "noteRequired"
      ? undefined // shown on the note itself
      : (clientError ?? (pending ? undefined : state.formError));
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <ul aria-label={t("detail.lines")} className="flex flex-col gap-3">
        {order.lines.map((line, i) => {
          const name = productName(line, locale);
          const unit = t(`units.${line.unit}`);
          const qty = qtys[i];
          const cost = costs[i];
          return (
            <li
              key={line.productId}
              className={`${cardClass} flex flex-col gap-3`}
            >
              <p className="font-semibold wrap-anywhere">
                <bdi>{name}</bdi>
              </p>
              <p className="text-sm text-muted-foreground">
                {t("receive.progress", {
                  received: formatQty(line.qtyReceived, locale, false),
                  ordered: formatQty(line.qty, locale, false),
                  unit,
                })}
              </p>
              <div className="flex flex-wrap items-start gap-3">
                <div className="w-32 sm:w-40">
                  <FormField
                    name={`qty-${line.productId}`}
                    label={t("receive.now", { unit })}
                    aria-label={t("receive.nowOf", { name })}
                    dir="ltr"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={20}
                    value={rows[i].qty}
                    readOnly={!ready}
                    onChange={(e) =>
                      edit(line.productId, { qty: e.target.value })
                    }
                    onKeyDown={noEnter}
                    error={
                      qty === null || qty.ok
                        ? undefined
                        : t(`errors.${qty.error}`)
                    }
                  />
                </div>
                <div className="w-32 sm:w-40">
                  <FormField
                    name={`cost-${line.productId}`}
                    label={t("form.cost")}
                    aria-label={t("form.costOf", { name })}
                    dir="ltr"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={20}
                    value={rows[i].cost}
                    readOnly={!ready}
                    onChange={(e) =>
                      edit(line.productId, { cost: e.target.value })
                    }
                    onKeyDown={noEnter}
                    // Only for a line that came: a skipped one isn't saved.
                    error={
                      cost.ok || qty === null
                        ? undefined
                        : t(`errors.${cost.error}`)
                    }
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <FormField
        name="note"
        label={t("receive.note")}
        hint={t("receive.noteHint")}
        error={
          clientError === "noteRequired" ? t("errors.noteRequired") : undefined
        }
        maxLength={200}
        autoComplete="off"
        value={note}
        readOnly={!ready}
        onChange={(e) => {
          setNote(e.target.value);
          if (clientError === "noteRequired") setClientError(null);
        }}
        onKeyDown={noEnter}
      />

      {question && !agreed && (
        <div
          ref={dialog}
          tabIndex={-1}
          role="alertdialog"
          aria-labelledby="over-question"
          aria-describedby="over-note"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuestion(null);
              focus(`qty-${question.productId}`);
            }
          }}
          className={`${cardClass} flex flex-col gap-3 border-amber-500`}
        >
          <p id="over-question" className="font-medium">
            {/* Each in its own direction: a Latin name in Arabic. */}
            {t.rich("receive.overQuestion", {
              name: question.name,
              left: question.left,
              b: (chunks) => <bdi>{chunks}</bdi>,
              n: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
            })}
          </p>
          <p id="over-note" className="text-sm text-muted-foreground">
            {t("receive.overNote")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                setAgreed(true);
                setQuestion(null);
                if (!note.trim()) {
                  setClientError("noteRequired");
                  focus("note");
                }
              }}
            >
              {t("receive.overYes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setQuestion(null);
                focus(`qty-${question.productId}`);
              }}
            >
              {t("receive.overNo")}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      )}
      <SaveBar>
        <Button type="submit" disabled={pending || !ready}>
          {t("receive.save")}
        </Button>
        <Link
          href={`/app/purchases/${order.id}`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("form.cancel")}
        </Link>
      </SaveBar>
    </form>
  );
}
