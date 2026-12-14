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

import { cardClass } from "@/components/app/page-layout";
import { orNoAnswer } from "@/components/app/or-no-answer";
import { SaveBar } from "@/components/app/save-bar";
import { useSendOnce } from "@/components/app/use-send-once";
import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import { SearchPicker } from "@/components/sales/search-picker";
import { Button, buttonVariants } from "@/components/ui/button";
import { displayPhone } from "@/lib/contacts/normalize-phone";
import { formatMoney } from "@/lib/format-money";
import { documentTotal, lineTotal } from "@/lib/pricing";
import type { Unit } from "@/lib/products/product-repository";
import {
  findCustomersAction,
  findProductsAction,
  saveQuotationAction,
  type FoundProduct,
  type QuotationFormState,
} from "@/lib/sales-actions";
import { productName } from "@/lib/sales/product-name";
import { readQty, readQuotation } from "@/lib/sales/quotation-form";
import type { SalesDocument } from "@/lib/sales/sales-repository";

type Line = {
  productId: string;
  name: string;
  unit: Unit;
  unitPrice: number;
  qty: string; // as typed
};

// After a lost answer, saving again is safe: same id, so one quotation.
const save = orNoAnswer(saveQuotationAction, { formError: "noAnswer" });

// Add or edit a quotation (T-SAL-1): pick the customer, then the products.
// The total here is only to see it: the browser sends products and
// quantities, and the database takes the prices from the products. Sent only
// by JavaScript, once per tap (useSendOnce), and only when the page is ready.
export function QuotationForm({
  quotation,
  shopId,
  currency,
  locale,
}: {
  quotation?: SalesDocument; // the draft being edited
  shopId: string;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = useTranslations("Sales");
  const [state, formAction, pending] = useActionState<
    QuotationFormState,
    FormData
  >(save, {});
  const canSend = useSendOnce(state);
  const ready = useHydrated();
  // The quotation's id is made here, once: trying again after a lost answer
  // saves the same quotation, not a second one. (A new visit makes a new id.
  // If Next's cacheComponents is ever turned on, Back would bring this form
  // back with its old id, and Save would change the first quotation.)
  const newId = useRef<string>(undefined);

  const [scanning, setScanning] = useState(0); // scans without an answer
  const [missed, setMissed] = useState<string[]>([]); // scans not found
  const [changing, setChanging] = useState(false); // tapped "Change customer"
  const [customer, setCustomer] = useState(
    quotation?.contactId
      ? { id: quotation.contactId, name: quotation.contactName ?? "" }
      : null,
  );
  const [lines, setLines] = useState<Line[]>(
    () =>
      quotation?.lines.map((line) => ({
        productId: line.productId,
        name: productName(line, locale),
        unit: line.unit,
        unitPrice: line.unitPrice,
        qty: String(line.qty),
      })) ?? [],
  );
  const [added, setAdded] = useState(""); // for screen readers
  const [tried, setTried] = useState(false); // show what's missing
  const [clientError, setClientError] = useState<string | null>(null);

  const money = (amount: number) => formatMoney(amount, currency, locale);
  const read = lines.map((line) => readQty(line.qty, line.unit));
  const total = documentTotal(
    lines.flatMap(({ unitPrice }, i) => {
      const result = read[i];
      return result.ok ? [{ qty: result.qty, unitPrice }] : [];
    }),
  );

  // After a refused save, go to the first thing to fix.
  const form = useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (refusals)
      form.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [refusals]);

  const focusProducts = () =>
    form.current?.querySelector<HTMLElement>("#productSearch")?.focus();

  function addProduct(product: FoundProduct) {
    const name = productName(product, locale);
    // Removed and added again: the database keeps the price it was quoted.
    const quoted = quotation?.lines.find((l) => l.productId === product.id);
    setClientError(null);
    setAdded(t("form.added", { name }));
    setLines((now) => {
      const there = now.find((line) => line.productId === product.id);
      if (!there)
        return [
          ...now,
          {
            productId: product.id,
            name,
            unit: product.unit,
            unitPrice: quoted?.unitPrice ?? product.salePrice,
            qty: "1",
          },
        ];
      // Picked or scanned again: one more.
      const qty = readQty(there.qty, there.unit);
      return now.map((line) =>
        line === there
          ? {
              ...line,
              qty: qty.ok ? String(Number((qty.qty + 1).toFixed(3))) : "1",
            }
          : line,
      );
    });
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const refuse = (error: string) => {
      setTried(true);
      setClientError(error);
      setRefusals((n) => n + 1);
    };
    const sent = [];
    for (const [i, { productId }] of lines.entries()) {
      const result = read[i];
      if (!result.ok) return refuse("fixLines");
      sent.push({ productId, qty: result.qty });
    }
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", quotation?.id ?? (newId.current ??= crypto.randomUUID()));
    data.set("contactId", customer?.id ?? "");
    data.set("lines", JSON.stringify(sent));
    const checked = readQuotation(data);
    if (!checked.ok) return refuse(checked.error);
    if (!canSend()) return;
    setClientError(null);
    startTransition(() => formAction(data));
  }

  const error = clientError ?? (pending ? undefined : state.formError);
  const texts = {
    searching: t("form.searching"),
    found: t("form.found"),
    failed: t("errors.searchFailed"),
  };
  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-6"
    >
      <section aria-labelledby="customer" className="flex flex-col gap-2">
        <h2 id="customer" className="text-lg font-semibold">
          {t("form.customer")}
        </h2>
        {customer ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 shadow-sm">
            <p className="min-w-0 font-semibold wrap-anywhere">
              <bdi>{customer.name}</bdi>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setChanging(true);
                setCustomer(null);
              }}
            >
              {t("form.change")}
            </Button>
          </div>
        ) : (
          <SearchPicker
            name="customerSearch"
            label={t("form.findCustomer")}
            error={
              tried && clientError !== "fixLines"
                ? t("errors.contactRequired")
                : undefined
            }
            autoFocus={changing}
            find={findCustomersAction}
            onPick={(contact) => {
              setCustomer(contact);
              setClientError(null);
              focusProducts(); // this box is gone; products come next
            }}
            texts={{ ...texts, none: t("form.noCustomers") }}
          >
            {(contact) => (
              <>
                <bdi className="min-w-0 font-medium wrap-anywhere">
                  {contact.name}
                </bdi>
                <bdi dir="ltr" className="text-sm text-muted-foreground">
                  {displayPhone(contact.phone)}
                </bdi>
              </>
            )}
          </SearchPicker>
        )}
      </section>

      <section aria-labelledby="products" className="flex flex-col gap-3">
        <h2 id="products" className="text-lg font-semibold">
          {t("form.products")}
        </h2>
        <SearchPicker
          name="productSearch"
          label={t("form.findProduct")}
          hint={t("form.findProductHint")}
          find={findProductsAction}
          onPick={addProduct}
          onScanning={(change) => setScanning((n) => n + change)}
          onMissed={(text) =>
            setMissed((now) => (now.includes(text) ? now : [...now, text]))
          }
          texts={{ ...texts, none: t("form.noProducts") }}
        >
          {(product) => (
            <>
              <bdi className="min-w-0 font-medium wrap-anywhere">
                {productName(product, locale)}
              </bdi>
              <bdi className="shrink-0 text-sm tabular-nums">
                {money(product.salePrice)}
              </bdi>
            </>
          )}
        </SearchPicker>
        <p role="status" className="sr-only">
          {added}
        </p>
        {missed.length > 0 && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive px-4 py-2 text-sm text-destructive"
          >
            <span className="min-w-0 wrap-anywhere">
              {t("form.missed", { codes: missed.join(", ") })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setMissed([]);
                focusProducts();
              }}
            >
              {t("form.missedOk")}
            </Button>
          </div>
        )}

        {lines.length === 0 ? (
          <p className="text-muted-foreground">{t("form.empty")}</p>
        ) : (
          <ul aria-label={t("form.lines")} className="flex flex-col gap-3">
            {lines.map((line, i) => {
              const result = read[i];
              return (
                <li
                  key={line.productId}
                  className={`${cardClass} flex flex-col gap-3`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold wrap-anywhere">
                        <bdi>{line.name}</bdi>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {t("form.each", {
                          price: money(line.unitPrice),
                          unit: t(`units.${line.unit}`),
                        })}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={t("form.removeOf", { name: line.name })}
                      onClick={() => {
                        setLines((now) =>
                          now.filter((l) => l.productId !== line.productId),
                        );
                        setClientError(null);
                        // This button is gone: don't lose the focus.
                        focusProducts();
                      }}
                    >
                      {t("form.remove")}
                    </Button>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-36">
                      <FormField
                        name={`qty-${line.productId}`}
                        label={t("form.qty")}
                        aria-label={t("form.qtyOf", { name: line.name })}
                        dir="ltr"
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={20}
                        value={line.qty}
                        readOnly={!ready}
                        onChange={(event) => {
                          const qty = event.target.value;
                          setLines((now) =>
                            now.map((l) =>
                              l.productId === line.productId
                                ? { ...l, qty }
                                : l,
                            ),
                          );
                          if (clientError === "fixLines") setClientError(null);
                        }}
                        // A barcode scanned into this box must not save.
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.preventDefault();
                        }}
                        error={
                          result.ok || (line.qty === "" && !tried)
                            ? undefined
                            : t(`errors.${result.error}`)
                        }
                      />
                    </div>
                    <p className="pt-8 font-semibold tabular-nums">
                      <bdi>
                        {result.ok
                          ? money(lineTotal(result.qty, line.unitPrice))
                          : "-"}
                      </bdi>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="flex items-baseline justify-between gap-3 text-lg font-bold">
          <span>{t("form.total")}</span>
          <bdi className="tabular-nums">{money(total)}</bdi>
        </p>
      </section>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      )}
      <SaveBar>
        {/* Not while a scan is unanswered: it would be left out. */}
        <Button type="submit" disabled={pending || !ready || scanning > 0}>
          {t("form.save")}
        </Button>
        <Link
          href={quotation ? `/app/sales/${quotation.id}` : "/app/sales"}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("form.cancel")}
        </Link>
      </SaveBar>
    </form>
  );
}
