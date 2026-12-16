"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { cardClass } from "@/components/app/page-layout";
import { SaveBar } from "@/components/app/save-bar";
import { useSendOnce } from "@/components/app/use-send-once";
import { useHydrated } from "@/components/auth/use-hydrated";
import { CartLines } from "@/components/sales/cart-lines";
import {
  CustomerPicker,
  type Customer,
} from "@/components/sales/customer-picker";
import { NotAdded } from "@/components/sales/not-added";
import {
  payCash,
  PaymentFields,
  readPay,
  type Pay,
} from "@/components/sales/payment-fields";
import { DiscountBox } from "@/components/sales/discount-box";
import { SaleDiscount } from "@/components/sales/sale-discount";
import { isUnsure, type Unsure } from "@/components/sales/unsure";
import { SearchPicker } from "@/components/sales/search-picker";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import { formatQty } from "@/lib/format-stock";
import type { Role } from "@/lib/permissions";
import { biggestDiscount, documentTotal, moneyDecimals } from "@/lib/pricing";
import {
  askOwnerAction,
  findProductsAction,
  quickSaleAction,
  type QuickSaleState,
} from "@/lib/sales-actions";
import { cartReducer, emptyCart, lineProblem } from "@/lib/sales/cart";
import { discountPolicy } from "@/lib/sales/discount-policy";
import {
  paymentStrategies,
  planPayment,
  type PayMethod,
} from "@/lib/sales/payment-methods";
import { productName } from "@/lib/sales/product-name";
import { readDiscount, readQty } from "@/lib/sales/quotation-form";

const sell = orNoAnswer(quickSaleAction, { formError: "noAnswer" });
const askOwner = orNoAnswer(askOwnerAction, { formError: "noAnswer" });
const findForSale = (text: string) => findProductsAction(text, true);

type State = Unsure<QuickSaleState>;

// Refused because of the payment, not the cart: the payment stays open.
const isPayProblem = (error = "") =>
  [
    "overLimit",
    "customerRequired",
    "contactRequired",
    "contactNotFound",
    "invalidPayment",
    "paymentTooBig",
  ].includes(error);

const focusScanBox = (root: HTMLElement | null) =>
  root?.querySelector<HTMLInputElement>("#productSearch")?.focus();
/** The first thing to fix, else the scan box. */
function focusFirstProblem(root: HTMLElement | null) {
  const wrong = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (wrong) wrong.focus();
  else focusScanBox(root);
}

// The quick sale (T-SAL-3, PRD 04): scan, scan, pay, receipt. The cart is only
// in this page until Pay; then the whole sale goes to the server at once. The
// browser sends products, quantities and the total the customer was told; the
// prices come from the database. From the keyboard: F2 goes to the scan box,
// F9 to the payment, Enter takes cash. Other ways to pay (T-SAL-4) are the
// strategies in payment-methods.ts. A discount over 20% (T-SAL-5) that isn't
// the owner's can't be paid here: it goes to the owner as an order.
export function QuickSale({
  shopId,
  role,
  currency,
  locale,
  canGoOverLimit,
}: {
  shopId: string;
  role: Role; // shows Pay or Ask the owner; the database checks the role
  currency: string;
  locale: "ar" | "en";
  canGoOverLimit: boolean; // shows the button; the database checks the role
}) {
  const t = useTranslations("Sales");
  const ready = useHydrated();
  const [cart, change] = useReducer(cartReducer, emptyCart);
  const [missed, setMissed] = useState<string[]>([]);
  const [scanning, setScanning] = useState(0); // scans without an answer
  const [added, setAdded] = useState(""); // for screen readers
  const [paying, setPaying] = useState(false); // the payment is open
  const [pay, setPay] = useState<Pay>(payCash);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [saleDiscount, setSaleDiscount] = useState(""); // in %, as typed
  const payButton = useRef<HTMLButtonElement>(null);
  // What this page says itself; null: show the server's last answer.
  const [clientError, setClientError] = useState<string | null>(null);
  const [state, action, pending] = useActionState<State, FormData>(
    async (prev, data) => {
      const send = data.has("ask") ? askOwner : sell;
      const answer: State = await send(prev, data);
      answer.unsure = isUnsure(prev, answer);
      if (answer.prices) change({ type: "prices", prices: answer.prices });
      if (answer.productId)
        change({
          type: "available",
          productId: answer.productId,
          available: answer.available ?? 0,
        });
      if (!answer.unsure && !isPayProblem(answer.formError)) setPaying(false);
      return answer;
    },
    {},
  );
  const canSend = useSendOnce(state);
  // The invoice's id, made once: trying again can't sell twice.
  const id = useRef<string>(undefined);
  const quotationId = useRef<string>(undefined); // the same, for the owner

  const root = useRef<HTMLDivElement>(null);
  const focusScan = () => focusScanBox(root.current);
  const focusCart = () => focusFirstProblem(root.current);
  // Refused: only now is the cart open again, with the problem marked.
  useEffect(() => {
    if (state.formError && !state.unsure && !isPayProblem(state.formError))
      focusFirstProblem(root.current);
  }, [state]);

  const unsure = paying && !pending && state.unsure === true;
  const frozen = pending || unsure;
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const lines = cart.lines.flatMap(
    ({ productId, qty, unit, unitPrice, discount = "" }) => {
      const read = readQty(qty, unit);
      const off = readDiscount(discount);
      const discountPct = off.ok ? off.pct : 0;
      return read.ok
        ? [{ productId, qty: read.qty, unitPrice, discountPct }]
        : [];
    },
  );
  const saleRead = readDiscount(saleDiscount);
  const salePct = saleRead.ok ? saleRead.pct : 0;
  const total = documentTotal(lines, salePct);
  const asks =
    discountPolicy.check(biggestDiscount(lines, salePct), role) ===
    "needs_approval";
  const problem =
    cart.lines.length === 0
      ? "linesRequired"
      : cart.lines.some(lineProblem) || !saleRead.ok
        ? "fixLines"
        : null;

  const typed = readPay(pay, moneyDecimals(currency));
  const plan =
    typed && planPayment(typed, total, { hasCustomer: customer !== null });
  const needsCustomer =
    pay.mode === "account" || Boolean(pay.typed.account?.trim());

  // A scan that couldn't be added, just now: back to the cart to see it.
  const notices = missed.length + cart.short.length;
  const [noticesBefore, setNoticesBefore] = useState(0);
  if (notices !== noticesBefore) {
    setNoticesBefore(notices);
    if (notices > noticesBefore) setPaying(false);
  }

  function backToCart() {
    setPaying(false);
    focusCart();
  }

  function openPayment() {
    if (!ready || frozen) return;
    // Always cash first: a choice left from before could put this sale on
    // somebody else's account.
    if (!paying) {
      setPay(payCash);
      setCustomer(null);
    }
    setClientError(problem ?? "");
    if (problem) focusCart();
    else setPaying(true);
  }

  function finish(overLimitOk = false) {
    // A scan is still on its way: it belongs to this sale.
    if (scanning > 0 || problem) return;
    // To the search box: that is where it's said, for a screen reader too.
    const focusCustomer = () =>
      root.current?.querySelector<HTMLElement>("#customerSearch")?.focus();
    if (asks) {
      if (!customer) {
        focusCustomer();
        return setClientError("contactRequired");
      }
    } else {
      if (!plan) return setClientError("amountInvalid");
      if (!plan.ok) {
        if (plan.error === "customerRequired") focusCustomer();
        return setClientError(plan.error);
      }
    }
    if (!canSend()) return;
    const newId = asks ? quotationId : id;
    const paid = !asks && plan?.ok ? plan : null;
    const data = new FormData();
    data.set("shopId", shopId);
    if (asks) data.set("ask", "yes");
    data.set(
      "sale",
      JSON.stringify({
        id: (newId.current ??= crypto.randomUUID()),
        lines: lines.map(({ productId, qty, discountPct }) => ({
          productId,
          qty,
          discountPct,
        })),
        discountPct: salePct,
        total,
        payments: paid?.payments,
        contactId: asks || (paid && paid.onAccount > 0) ? customer?.id : null,
        overLimitOk,
      }),
    );
    setClientError(null);
    startTransition(() => action(data));
  }

  // The keyboard, wherever the focus is.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Enter held down on Pay must not press Cash too.
      if (event.key === "Enter" && event.repeat) event.preventDefault();
      if (event.key === "F9") {
        event.preventDefault();
        openPayment();
      } else if (event.key === "F2") {
        event.preventDefault();
        if (frozen) return;
        setPaying(false);
        focusScan();
      } else if (frozen) {
        return;
      } else if (paying && event.key === "Escape") {
        backToCart();
      } else if (
        event.target instanceof Element &&
        event.target.matches("[data-payment] input")
      ) {
        return; // an amount, or the customer's name
      } else if (
        // Typing while the payment is open (or nothing has the focus) is a
        // scanner: one more product. It goes to the scan box, or the Enter at
        // its end would take the cash.
        (paying || document.activeElement === document.body) &&
        event.key.length === 1 &&
        event.key !== " "
      ) {
        setPaying(false);
        // Unless it's a quantity: somebody tapped that box.
        if (!(event.target instanceof HTMLInputElement)) focusScan();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const error = clientError ?? (pending ? undefined : state.formError);
  const shortName =
    cart.lines.find((l) => l.productId === state.productId)?.name ?? "";
  // Said under the search box already.
  const noCustomer =
    !customer &&
    (asks
      ? error === "contactRequired"
      : error === "customerRequired" && needsCustomer);
  const errorText =
    !error || noCustomer
      ? null
      : ["noAnswer", "generic"].includes(error)
        ? t("errors.unsure")
        : error === "amountInvalid"
          ? t("pay.amountInvalid")
          : t(`errors.${error}`, {
              name: shortName,
              available: state.available ?? 0,
              total: money(total),
              left: money(plan && !plan.ok ? plan.left : 0),
              amount: money(state.over ?? 0),
            });
  const overLimit = !pending && error === "overLimit";
  return (
    <div
      ref={root}
      className="grid items-start gap-6 md:grid-cols-[2fr_3fr] lg:grid-cols-2"
    >
      <fieldset disabled={frozen} className="flex min-w-0 flex-col gap-3">
        <SearchPicker
          name="productSearch"
          label={t("quick.scan")}
          autoFocus
          find={findForSale}
          onPick={(product) => {
            const name = productName(product, locale);
            setClientError("");
            setAdded(t("form.added", { name }));
            change({
              type: "add",
              product: {
                productId: product.id,
                name,
                unit: product.unit,
                unitPrice: product.salePrice,
                available: product.available ?? 0,
              },
            });
          }}
          onScanning={(n) => setScanning((now) => now + n)}
          onMissed={(text) =>
            setMissed((now) => (now.includes(text) ? now : [...now, text]))
          }
          texts={{
            searching: t("form.searching"),
            found: t("form.found"),
            failed: t("errors.searchFailed"),
            none: t("form.noProducts"),
          }}
        >
          {(product) => (
            <>
              <bdi className="min-w-0 font-medium wrap-anywhere">
                {productName(product, locale)}
              </bdi>
              <span className="flex shrink-0 flex-col items-end text-sm tabular-nums">
                <bdi>{money(product.salePrice)}</bdi>
                <span className="text-muted-foreground">
                  {t("quick.left", {
                    qty: formatQty(
                      Math.max(product.available ?? 0, 0),
                      locale,
                      false,
                    ),
                  })}
                </span>
              </span>
            </>
          )}
        </SearchPicker>
        <p
          aria-hidden="true"
          className="hidden text-sm text-muted-foreground md:block"
        >
          {t("quick.keys", { search: "F2", pay: "F9" })}
        </p>
        <p role="status" className="sr-only">
          {added}
        </p>
        <NotAdded
          missed={missed}
          short={cart.short}
          onSeen={() => {
            setMissed([]);
            change({ type: "seen" });
            focusScan();
          }}
        />
      </fieldset>

      <section
        aria-labelledby="cart"
        className={`${cardClass} flex min-w-0 flex-col gap-4`}
      >
        <h2 id="cart" className="text-lg font-semibold">
          {t("quick.cart")}
        </h2>
        <fieldset disabled={frozen} className="min-w-0">
          <CartLines
            lines={cart.lines}
            money={money}
            onChange={(next) => {
              setClientError("");
              setPaying(false); // the total changes
              change(next);
              if (next.type !== "remove") return;
              focusScan(); // its button is gone
              // Empty: the next customer doesn't get this one's discount.
              if (cart.lines.length === 1) setSaleDiscount("");
            }}
            onDone={focusScan}
          />
        </fieldset>
        {cart.lines.length > 0 && (
          <fieldset
            disabled={frozen}
            className="flex min-w-0 flex-col gap-2 border-t pt-4"
          >
            <DiscountBox
              id="saleDiscount"
              text={t("discount.whole")}
              value={saleDiscount}
              errorId={saleRead.ok ? undefined : "saleDiscount-error"}
              onChange={(text) => {
                setClientError("");
                setPaying(false); // the total changes
                setSaleDiscount(text);
              }}
              onDone={focusScan}
            />
            {!saleRead.ok && (
              <p id="saleDiscount-error" className="text-sm text-destructive">
                {t(`errors.${saleRead.error}`)}
              </p>
            )}
            <SaleDiscount lines={lines} discountPct={salePct} money={money} />
          </fieldset>
        )}
        <p aria-live="polite" className="text-sm font-medium empty:hidden">
          {asks && t("errors.needsApproval")}
        </p>
        <p
          role="status"
          className="flex flex-wrap items-baseline justify-between gap-x-3 border-t pt-4 font-bold"
        >
          <span className="text-lg">{t("form.total")}</span>
          <bdi className="text-4xl tabular-nums">{money(total)}</bdi>
        </p>
        {paying && asks && (
          <fieldset disabled={frozen} className="min-w-0">
            <CustomerPicker
              customer={customer}
              error={
                error === "contactRequired"
                  ? t("errors.contactRequired")
                  : undefined
              }
              onPick={(picked) => {
                setCustomer(picked);
                setClientError("");
                if (picked) payButton.current?.focus();
              }}
            />
          </fieldset>
        )}
        {paying && !asks && (
          <fieldset disabled={frozen} className="min-w-0">
            <PaymentFields
              methods={Object.keys(paymentStrategies) as PayMethod[]}
              split
              pay={pay}
              onChange={(next) => {
                setPay(next);
                setClientError("");
              }}
              onDone={() => payButton.current?.focus()}
              plan={plan}
              money={money}
            >
              {needsCustomer && (
                <CustomerPicker
                  customer={customer}
                  error={
                    error === "customerRequired"
                      ? t("errors.customerRequired")
                      : undefined
                  }
                  onPick={(picked) => {
                    setCustomer(picked);
                    setClientError("");
                    if (picked) payButton.current?.focus();
                  }}
                />
              )}
            </PaymentFields>
          </fieldset>
        )}
        {errorText && (
          <div role="alert" className="text-sm text-destructive">
            <p>{errorText}</p>
            {overLimit && !canGoOverLimit && <p>{t("errors.overLimitAsk")}</p>}
          </div>
        )}
        {/* Its own button: a second Enter must not do it by accident. */}
        {overLimit && canGoOverLimit && (
          <Button
            variant="outline"
            className="h-12 self-start"
            onClick={() => finish(true)}
          >
            {t("pay.anyway")}
          </Button>
        )}
        <SaveBar>
          {paying ? (
            <div
              role="group"
              aria-label={
                asks
                  ? t("approval.ask")
                  : t("quick.payTitle", { total: money(total) })
              }
              className="flex flex-1 flex-wrap gap-2"
            >
              {/* Not disabled while saving: it would lose the focus. One tap
                  is one sale anyway (useSendOnce, and the sale's id). */}
              <Button
                ref={payButton}
                autoFocus
                className="h-14 flex-1 text-lg"
                aria-disabled={pending || scanning > 0}
                onClick={() => finish()}
              >
                {pending
                  ? t("quick.saving")
                  : scanning > 0
                    ? t("form.searching")
                    : unsure
                      ? t("quick.again")
                      : t(asks ? "approval.send" : "pay.finish")}
              </Button>
              {!frozen && (
                <Button variant="outline" className="h-14" onClick={backToCart}>
                  {t("quick.back")}
                </Button>
              )}
            </div>
          ) : (
            <Button
              className="h-14 flex-1 text-lg"
              aria-keyshortcuts="F9"
              disabled={!ready}
              onClick={openPayment}
            >
              {t(asks ? "approval.ask" : "quick.pay")}
            </Button>
          )}
        </SaveBar>
      </section>
    </div>
  );
}
