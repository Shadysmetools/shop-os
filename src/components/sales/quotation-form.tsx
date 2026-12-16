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
import {
  CustomerPicker,
  type Customer,
} from "@/components/sales/customer-picker";
import { NotAdded } from "@/components/sales/not-added";
import { LineDiscount, SaleDiscount } from "@/components/sales/sale-discount";
import { SearchPicker } from "@/components/sales/search-picker";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import type { Role } from "@/lib/permissions";
import { biggestDiscount, documentTotal, lineTotal } from "@/lib/pricing";
import type { Unit } from "@/lib/products/product-repository";
import {
  findProductsAction,
  saveQuotationAction,
  type FoundProduct,
  type QuotationFormState,
} from "@/lib/sales-actions";
import { addOne } from "@/lib/sales/cart";
import { discountPolicy } from "@/lib/sales/discount-policy";
import { productName } from "@/lib/sales/product-name";
import {
  readDiscount,
  readQty,
  readQuotation,
} from "@/lib/sales/quotation-form";
import type { SalesDocument } from "@/lib/sales/sales-repository";

type Line = {
  productId: string;
  name: string;
  unit: Unit;
  unitPrice: number;
  qty: string; // as typed
  discount: string; // in %, as typed (T-SAL-5)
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
  role,
  currency,
  locale,
}: {
  quotation?: SalesDocument; // the draft being edited
  shopId: string;
  role: Role; // to say beforehand that the owner must approve a discount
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
  const [customer, setCustomer] = useState<Customer | null>(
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
        discount: line.discountPct ? String(line.discountPct) : "",
      })) ?? [],
  );
  const [saleDiscount, setSaleDiscount] = useState(
    quotation?.discountPct ? String(quotation.discountPct) : "",
  );
  const [added, setAdded] = useState(""); // for screen readers
  const [tried, setTried] = useState(false); // show what's missing
  const [clientError, setClientError] = useState<string | null>(null);

  const money = (amount: number) => formatMoney(amount, currency, locale);
  const read = lines.map((line) => readQty(line.qty, line.unit));
  const lineDiscounts = lines.map((line) => readDiscount(line.discount));
  const pctOf = (result: ReturnType<typeof readDiscount>) =>
    result.ok ? result.pct : 0;
  const priced = lines.flatMap(({ unitPrice }, i) => {
    const result = read[i];
    const discountPct = pctOf(lineDiscounts[i]);
    return result.ok ? [{ qty: result.qty, unitPrice, discountPct }] : [];
  });
  const saleRead = readDiscount(saleDiscount);
  const salePct = pctOf(saleRead);
  const total = documentTotal(priced, salePct);
  const asks =
    discountPolicy.check(biggestDiscount(priced, salePct), role) ===
    "needs_approval";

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
    const line = {
      productId: product.id,
      name,
      unit: product.unit,
      unitPrice: quoted?.unitPrice ?? product.salePrice,
    };
    setLines((now) => {
      const there = now.find((l) => l.productId === product.id);
      return addOne(now, { ...line, discount: there?.discount ?? "" }).lines;
    });
  }

  function editLine(productId: string, changes: Partial<Line>) {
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
      const result = read[i];
      const discount = lineDiscounts[i];
      if (!result.ok || !discount.ok) return refuse("fixLines");
      sent.push({ productId, qty: result.qty, discountPct: discount.pct });
    }
    if (!saleRead.ok) return refuse("fixLines");
    const data = new FormData();
    data.set("shopId", shopId);
    data.set("id", quotation?.id ?? (newId.current ??= crypto.randomUUID()));
    data.set("contactId", customer?.id ?? "");
    data.set("lines", JSON.stringify(sent));
    data.set("discountPct", String(salePct));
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
        <CustomerPicker
          customer={customer}
          error={
            tried && clientError !== "fixLines"
              ? t("errors.contactRequired")
              : undefined
          }
          onPick={(contact) => {
            setCustomer(contact);
            if (!contact) return;
            setClientError(null);
            focusProducts(); // this box is gone; products come next
          }}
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
        <NotAdded
          missed={missed}
          onSeen={() => {
            setMissed([]);
            focusProducts();
          }}
        />

        {lines.length === 0 ? (
          <p className="text-muted-foreground">{t("form.empty")}</p>
        ) : (
          <ul aria-label={t("form.lines")} className="flex flex-col gap-3">
            {lines.map((line, i) => {
              const result = read[i];
              const discount = lineDiscounts[i];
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
                        <LineDiscount pct={pctOf(discount)} />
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
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="w-28 sm:w-36">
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
                        onChange={(event) =>
                          editLine(line.productId, { qty: event.target.value })
                        }
                        onKeyDown={noEnter}
                        error={
                          result.ok || (line.qty === "" && !tried)
                            ? undefined
                            : t(`errors.${result.error}`)
                        }
                      />
                    </div>
                    <div className="w-28 sm:w-36">
                      <FormField
                        name={`discount-${line.productId}`}
                        label={t("discount.percent")}
                        aria-label={t("discount.of", { name: line.name })}
                        dir="ltr"
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={20}
                        value={line.discount}
                        readOnly={!ready}
                        onChange={(event) =>
                          editLine(line.productId, {
                            discount: event.target.value,
                          })
                        }
                        onKeyDown={noEnter}
                        error={
                          discount.ok
                            ? undefined
                            : t(`errors.${discount.error}`)
                        }
                      />
                    </div>
                    <p className="ms-auto self-end pb-2.5 font-semibold tabular-nums">
                      <bdi>
                        {result.ok
                          ? money(
                              lineTotal(
                                result.qty,
                                line.unitPrice,
                                pctOf(discount),
                              ),
                            )
                          : "-"}
                      </bdi>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {lines.length > 0 && (
          <FormField
            name="saleDiscount"
            label={t("discount.wholePercent")}
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            maxLength={20}
            className="w-28 sm:w-36"
            value={saleDiscount}
            readOnly={!ready}
            onChange={(event) => {
              setSaleDiscount(event.target.value);
              if (clientError === "fixLines") setClientError(null);
            }}
            onKeyDown={noEnter}
            error={saleRead.ok ? undefined : t(`errors.${saleRead.error}`)}
          />
        )}
        <p aria-live="polite" className="text-sm font-medium empty:hidden">
          {asks && t("errors.needsApproval")}
        </p>
        <SaleDiscount lines={priced} discountPct={salePct} money={money} />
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
