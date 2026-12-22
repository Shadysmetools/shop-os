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
import { SearchPicker } from "@/components/sales/search-picker";
import { Button, buttonVariants } from "@/components/ui/button";
import { displayPhone } from "@/lib/contacts/normalize-phone";
import { formatMoney } from "@/lib/format-money";
import {
  documentTotal,
  lineTotal,
  moneyDecimals,
  toMoneyInput,
} from "@/lib/pricing";
import type { Unit } from "@/lib/products/product-repository";
import {
  findPurchaseProductsAction,
  findSuppliersAction,
  savePurchaseOrderAction,
  type FoundPurchaseProduct,
  type PurchaseFormState,
} from "@/lib/purchase-actions";
import { readCost, readPurchaseOrder } from "@/lib/purchasing/purchase-form";
import type { PurchaseOrder } from "@/lib/purchasing/purchase-repository";
import { productName } from "@/lib/sales/product-name";
import { readQty } from "@/lib/sales/quotation-form";

type Supplier = { id: string; name: string };
export type PurchaseFormLine = {
  productId: string;
  name: string;
  unit: Unit;
  qty: string; // as typed
  cost: string; // in pounds, as typed
};

// After a lost answer, saving again is safe: same id, so one order.
const save = orNoAnswer(savePurchaseOrderAction, { formError: "noAnswer" });

// Add or edit a purchase order (T-PUR-1): the supplier, when it should come,
// and the products with how many and at what cost. Sent only by JavaScript,
// once per tap, and only when the page is ready.
export function PurchaseOrderForm({
  order,
  prefill,
  shopId,
  currency,
  locale,
}: {
  order?: PurchaseOrder; // the one being edited
  // A new order with these already in it (from the low-stock list, T-PUR-1).
  prefill?: { supplier: Supplier | null; lines: PurchaseFormLine[] };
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
  const newId = useRef<string>(undefined);
  const decimals = moneyDecimals(currency);

  const [supplier, setSupplier] = useState<Supplier | null>(
    order
      ? { id: order.supplierId, name: order.supplierName }
      : (prefill?.supplier ?? null),
  );
  const [changingSupplier, setChangingSupplier] = useState(false);
  const [expectedDate, setExpectedDate] = useState(order?.expectedDate ?? "");
  const [lines, setLines] = useState<PurchaseFormLine[]>(
    () =>
      order?.lines.map((line) => ({
        productId: line.productId,
        name: productName(line, locale),
        unit: line.unit,
        qty: String(line.qty),
        cost: toMoneyInput(line.unitCost, decimals),
      })) ??
      prefill?.lines ??
      [],
  );
  const [scanning, setScanning] = useState(0);
  const [added, setAdded] = useState(""); // for screen readers
  const [tried, setTried] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  const money = (amount: number) => formatMoney(amount, currency, locale);
  const qtys = lines.map((line) => readQty(line.qty, line.unit));
  const costs = lines.map((line) => readCost(line.cost, decimals));
  const totals = lines.map((_, i) => {
    const qty = qtys[i];
    const cost = costs[i];
    return qty.ok && cost.ok ? lineTotal(qty.qty, cost.cost) : null;
  });
  // Only when every line can be counted: a part of it would look like all.
  const total = totals.every((n) => n !== null)
    ? documentTotal(
        lines.map((_, i) => ({
          qty: (qtys[i] as { qty: number }).qty,
          unitPrice: (costs[i] as { cost: number }).cost,
        })),
      )
    : null;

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

  function addProduct(product: FoundPurchaseProduct) {
    const name = productName(product, locale);
    setClientError(null);
    setAdded(t("form.added", { name }));
    setLines((now) =>
      now.some((l) => l.productId === product.id)
        ? now
        : [
            ...now,
            {
              productId: product.id,
              name,
              unit: product.unit,
              qty: "1",
              // No cost yet (0): nothing to start from, so it is typed.
              cost: product.costPrice
                ? toMoneyInput(product.costPrice, decimals)
                : "",
            },
          ],
    );
  }
  function editLine(productId: string, changes: Partial<PurchaseFormLine>) {
    setLines((now) =>
      now.map((l) => (l.productId === productId ? { ...l, ...changes } : l)),
    );
    if (clientError === "fixLines") setClientError(null);
  }
  // A barcode scanned into a box must not save.
  const noEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter") event.preventDefault();
  };

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const refuse = (error: string) => {
      setTried(true);
      setClientError(error);
      setRefusals((n) => n + 1);
    };
    const sent = [];
    for (const [i, { productId }] of lines.entries()) {
      const qty = qtys[i];
      const cost = costs[i];
      if (!qty.ok || !cost.ok) return refuse("fixLines");
      sent.push({ productId, qty: qty.qty, unitCost: cost.cost });
    }
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", order?.id ?? (newId.current ??= crypto.randomUUID()));
    data.set("supplierId", supplier?.id ?? "");
    data.set("expectedDate", expectedDate);
    data.set("lines", JSON.stringify(sent));
    const checked = readPurchaseOrder(data);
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
      <section aria-labelledby="supplier" className="flex flex-col gap-2">
        <h2 id="supplier" className="text-lg font-semibold">
          {t("form.supplier")}
        </h2>
        {supplier ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 shadow-sm">
            <p className="min-w-0 font-semibold wrap-anywhere">
              <bdi>{supplier.name}</bdi>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setChangingSupplier(true);
                setSupplier(null);
              }}
            >
              {t("form.change")}
            </Button>
          </div>
        ) : (
          <SearchPicker
            name="supplierSearch"
            label={t("form.findSupplier")}
            autoFocus={changingSupplier}
            error={
              tried && clientError === "supplierRequired"
                ? t("errors.supplierRequired")
                : undefined
            }
            find={findSuppliersAction}
            onPick={(contact) => {
              setSupplier({ id: contact.id, name: contact.name });
              setClientError(null);
              focusProducts();
            }}
            texts={{ ...texts, none: t("form.noSuppliers") }}
          >
            {(contact) => (
              <>
                <bdi className="min-w-0 font-medium wrap-anywhere">
                  {contact.name}
                </bdi>
                <bdi dir="ltr" className="shrink-0 text-sm tabular-nums">
                  {displayPhone(contact.phone)}
                </bdi>
              </>
            )}
          </SearchPicker>
        )}
        <FormField
          name="expectedDate"
          type="date"
          label={t("form.expectedDate")}
          hint={t("form.expectedDateHint")}
          className="w-48"
          value={expectedDate}
          readOnly={!ready}
          onChange={(event) => {
            setExpectedDate(event.target.value);
            if (clientError === "invalidDate") setClientError(null);
          }}
          onKeyDown={noEnter}
          error={
            clientError === "invalidDate" ? t("errors.invalidDate") : undefined
          }
        />
      </section>

      <section aria-labelledby="products" className="flex flex-col gap-3">
        <h2 id="products" className="text-lg font-semibold">
          {t("form.products")}
        </h2>
        <SearchPicker
          name="productSearch"
          label={t("form.findProduct")}
          hint={t("form.findProductHint")}
          find={findPurchaseProductsAction}
          onPick={addProduct}
          onScanning={(change) => setScanning((n) => n + change)}
          texts={{ ...texts, none: t("form.noProducts") }}
        >
          {(product) => (
            <>
              <bdi className="min-w-0 font-medium wrap-anywhere">
                {productName(product, locale)}
              </bdi>
              <bdi className="shrink-0 text-sm tabular-nums">
                {money(product.costPrice)}
              </bdi>
            </>
          )}
        </SearchPicker>
        <p role="status" className="sr-only">
          {added}
        </p>

        {lines.length === 0 ? (
          <p className="text-muted-foreground">{t("form.empty")}</p>
        ) : (
          <ul aria-label={t("form.lines")} className="flex flex-col gap-3">
            {lines.map((line, i) => {
              const qty = qtys[i];
              const cost = costs[i];
              return (
                <li
                  key={line.productId}
                  className={`${cardClass} flex flex-col gap-3`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-semibold wrap-anywhere">
                      <bdi>{line.name}</bdi>
                    </p>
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
                        focusProducts();
                      }}
                    >
                      {t("form.remove")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="w-28 sm:w-36">
                      <FormField
                        name={`qty-${line.productId}`}
                        label={t("form.qty", { unit: t(`units.${line.unit}`) })}
                        aria-label={t("form.qtyOf", { name: line.name })}
                        dir="ltr"
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={20}
                        value={line.qty}
                        readOnly={!ready}
                        onChange={(event) =>
                          editLine(line.productId, { qty: event.target.value })
                        }
                        onKeyDown={noEnter}
                        error={
                          qty.ok || (line.qty === "" && !tried)
                            ? undefined
                            : t(`errors.${qty.error}`)
                        }
                      />
                    </div>
                    <div className="w-28 sm:w-36">
                      <FormField
                        name={`cost-${line.productId}`}
                        label={t("form.cost")}
                        aria-label={t("form.costOf", { name: line.name })}
                        dir="ltr"
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={20}
                        value={line.cost}
                        readOnly={!ready}
                        onChange={(event) =>
                          editLine(line.productId, { cost: event.target.value })
                        }
                        onKeyDown={noEnter}
                        error={
                          cost.ok || (line.cost === "" && !tried)
                            ? undefined
                            : t(`errors.${cost.error}`)
                        }
                      />
                    </div>
                    <p className="ms-auto self-end pb-2.5 font-semibold tabular-nums">
                      <bdi>{totals[i] === null ? "-" : money(totals[i])}</bdi>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="flex items-baseline justify-between gap-3 text-lg font-bold">
          <span>{t("form.total")}</span>
          <bdi className="tabular-nums">
            {total === null ? "-" : money(total)}
          </bdi>
        </p>
      </section>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      )}
      <SaveBar>
        <Button type="submit" disabled={pending || !ready || scanning > 0}>
          {t("form.save")}
        </Button>
        <Link
          href={order ? `/app/purchases/${order.id}` : "/app/purchases"}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("form.cancel")}
        </Link>
      </SaveBar>
    </form>
  );
}
