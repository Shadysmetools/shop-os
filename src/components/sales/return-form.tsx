"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useRef, useState } from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { cardClass } from "@/components/app/page-layout";
import { SaveBar } from "@/components/app/save-bar";
import { useSendOnce } from "@/components/app/use-send-once";
import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import { isUnsure, type Unsure } from "@/components/sales/unsure";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import { formatQty } from "@/lib/format-stock";
import { returnItemsAction, type ReturnFormState } from "@/lib/sales-actions";
import { returnReasons, type ReturnReason } from "@/lib/sales/return-reasons";
import {
  planReturn,
  readReturnLines,
  returnable,
  returnedQty,
} from "@/lib/sales/returns";
import type { ReturnInput, SalesDocument } from "@/lib/sales/sales-repository";
import { cn } from "@/lib/utils";

const save = orNoAnswer(returnItemsAction, { formError: "noAnswer" });
type State = Unsure<ReturnFormState>;
type Method = "cash" | "card" | "account";

// What came back of an invoice, why, and how the customer gets their money
// (T-SAL-6). The amounts follow what is typed; the database works them out
// again, and refuses if its answer is another one.
export function ReturnForm({
  sale,
  names,
  shopId,
  currency,
  locale,
}: {
  sale: SalesDocument;
  names: Record<string, string>; // product id -> name
  shopId: string;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = useTranslations("Sales");
  const ready = useHydrated();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<ReturnReason | null>(null);
  // Back the way it was paid, if that was by card only.
  const [method, setMethod] = useState<Method>(
    sale.payments.length > 0 && sale.payments.every((p) => p.method === "card")
      ? "card"
      : "cash",
  );
  const [clientError, setClientError] = useState<string | null>(null);
  const [state, action, pending] = useActionState<State, FormData>(
    async (prev, data) => {
      const answer: State = await save(prev, data);
      return { ...answer, unsure: isUnsure(prev, answer) };
    },
    {},
  );
  const canSend = useSendOnce(state);
  // Made once, and what was sent: trying again after a lost answer sends the
  // same return, even if the page got new numbers meanwhile.
  const id = useRef<string>(undefined);
  const sent = useRef<ReturnInput>(undefined);
  const root = useRef<HTMLDivElement>(null);

  const money = (amount: number) => formatMoney(amount, currency, locale);
  const { lines, errors } = readReturnLines(typed, sale);
  const wrong = Object.keys(errors).length > 0;
  const plan = !wrong && lines.length > 0 ? planReturn(sale, lines) : null;
  const unsure = !pending && state.unsure === true;
  const methods: Method[] = sale.contactId
    ? ["cash", "card", "account"]
    : ["cash", "card"];

  /** Something changed: the old message isn't about this any more. */
  const changed = () => setClientError("");

  function send() {
    if (!unsure) {
      const problem = wrong
        ? "fixLines"
        : !plan
          ? "nothingBack"
          : !reason
            ? "reasonRequired"
            : null;
      if (problem || !plan || !reason) {
        setClientError(problem);
        const first = {
          fixLines: "input[aria-invalid]",
          nothingBack: "input",
          reasonRequired: "[data-reasons] button",
        }[problem ?? "nothingBack"];
        root.current?.querySelector<HTMLElement>(first)?.focus();
        return;
      }
      sent.current = {
        id: (id.current ??= crypto.randomUUID()),
        invoiceId: sale.id,
        lines,
        reason,
        refund: plan.refund,
        refundMethod: plan.refund > 0 && method !== "account" ? method : null,
      };
    }
    if (!ready || !canSend()) return;
    setClientError(null);
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("return", JSON.stringify(sent.current));
    startTransition(() => action(data));
  }

  const error = clientError ?? (pending ? undefined : state.formError);
  return (
    <div ref={root} className="flex flex-col gap-6">
      <fieldset
        disabled={pending || unsure}
        className="flex min-w-0 flex-col gap-6"
      >
        <section className="space-y-3">
          <h2 className="font-semibold">{t("returns.what")}</h2>
          {sale.lines.length > 1 && (
            <p className="text-sm text-muted-foreground">{t("returns.none")}</p>
          )}
          <ul className={cn(cardClass, "divide-y")}>
            {sale.lines.map((line) => {
              const { productId } = line;
              const problem = errors[productId];
              const back = returnedQty(sale, productId);
              const qty = (n: number) =>
                `${formatQty(n, locale, false)} ${t(`units.${line.unit}`)}`;
              const sold =
                back > 0
                  ? t("returns.soldBack", {
                      sold: qty(line.qty),
                      returned: qty(back),
                    })
                  : t("returns.sold", { sold: qty(line.qty) });
              return (
                <li
                  key={productId}
                  className="space-y-2 py-4 first:pt-0 last:pb-0"
                >
                  {returnable(sale, line) > 0 ? (
                    <FormField
                      name={`back-${productId}`}
                      label={t("returns.qty", { name: names[productId] })}
                      hint={sold}
                      error={
                        problem &&
                        (problem.error === "tooMany"
                          ? t("returns.tooMany", { max: qty(problem.max!) })
                          : t(`errors.${problem.error}`))
                      }
                      inputMode="decimal"
                      dir="ltr"
                      autoComplete="off"
                      maxLength={20}
                      className="max-w-40"
                      value={typed[productId] ?? ""}
                      onChange={(event) => {
                        setTyped({ ...typed, [productId]: event.target.value });
                        changed();
                      }}
                    />
                  ) : (
                    <>
                      <p className="font-medium wrap-anywhere">
                        <bdi>{names[productId]}</bdi>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {t("returns.allBack")}
                      </p>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {plan && <p>{t("returns.worth", { amount: money(plan.amount) })}</p>}
        </section>

        <section className="space-y-3">
          <h2 id="why" className="font-semibold">
            {t("returns.why")}
          </h2>
          <div
            role="group"
            aria-labelledby="why"
            data-reasons
            className="grid grid-cols-2 gap-2"
          >
            {returnReasons.map((one) => (
              <Choice
                key={one}
                on={one === reason}
                onChoose={() => {
                  setReason(one);
                  changed();
                }}
              >
                {t(`returns.reasons.${one}`)}
              </Choice>
            ))}
          </div>
          {reason === "faulty" && (
            <p className="text-sm text-muted-foreground">
              {t("returns.faultyHint")}
            </p>
          )}
        </section>

        {plan && plan.refund > 0 && (
          <section className="space-y-3">
            <h2 id="how" className="font-semibold">
              {t("returns.how")}
            </h2>
            <div
              role="group"
              aria-labelledby="how"
              className="grid grid-cols-2 gap-2"
            >
              {methods.map((one) => (
                <Choice
                  key={one}
                  on={one === method}
                  onChoose={() => {
                    setMethod(one);
                    changed();
                  }}
                >
                  {t(`returns.methods.${one}`)}
                </Choice>
              ))}
            </div>
          </section>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            `errors.${["noAnswer", "generic"].includes(error) ? "unsureReturn" : error}`,
          )}
        </p>
      )}
      <SaveBar>
        <Button
          type="button"
          className="h-12 px-6"
          aria-disabled={pending}
          disabled={!ready}
          onClick={send}
        >
          {pending
            ? t("quick.saving")
            : unsure
              ? t("quick.again")
              : t("returns.save")}
        </Button>
        <div
          role="status"
          className="flex min-w-0 flex-1 flex-col justify-center text-sm font-semibold"
        >
          {plan && plan.amount > plan.refund && (
            <p>
              {t("returns.offDebt", {
                amount: money(plan.amount - plan.refund),
              })}
            </p>
          )}
          {plan && plan.refund > 0 && (
            <p>{t(`returns.give.${method}`, { amount: money(plan.refund) })}</p>
          )}
        </div>
      </SaveBar>
    </div>
  );
}

function Choice({
  on,
  onChoose,
  children,
}: {
  on: boolean;
  onChoose: () => void;
  children: string;
}) {
  return (
    <Button
      type="button"
      variant={on ? "secondary" : "outline"}
      aria-pressed={on}
      className="h-auto min-h-12 whitespace-normal aria-pressed:border-primary aria-pressed:font-bold"
      onClick={onChoose}
    >
      {children}
    </Button>
  );
}
