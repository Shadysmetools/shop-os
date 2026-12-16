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
import { NotAdded } from "@/components/sales/not-added";
import { SearchPicker } from "@/components/sales/search-picker";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format-money";
import { formatQty } from "@/lib/format-stock";
import { documentTotal } from "@/lib/pricing";
import {
  findProductsAction,
  quickSaleAction,
  type QuickSaleState,
} from "@/lib/sales-actions";
import { cartReducer, emptyCart, lineProblem } from "@/lib/sales/cart";
import { productName } from "@/lib/sales/product-name";
import { readQty } from "@/lib/sales/quotation-form";

const sell = orNoAnswer(quickSaleAction, { formError: "noAnswer" });
const findForSale = (text: string) => findProductsAction(text, true);

// The sale may have been saved, and only the answer got lost: the cart must not
// change until we know, or trying again would be another sale. After that, a
// refusal that comes before the database is asked still doesn't tell us.
type State = QuickSaleState & { unsure?: boolean };
const isUnsure = (before: State, { formError = "" }: State) =>
  ["noAnswer", "generic"].includes(formError) ||
  (before.unsure === true && ["notAllowed", "shopChanged"].includes(formError));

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
// F9 to the payment, Enter takes cash.
export function QuickSale({
  shopId,
  currency,
  locale,
}: {
  shopId: string;
  currency: string;
  locale: "ar" | "en";
}) {
  const t = useTranslations("Sales");
  const ready = useHydrated();
  const [cart, change] = useReducer(cartReducer, emptyCart);
  const [missed, setMissed] = useState<string[]>([]);
  const [scanning, setScanning] = useState(0); // scans without an answer
  const [added, setAdded] = useState(""); // for screen readers
  const [paying, setPaying] = useState(false); // the payment is open
  // What this page says itself; null: show the server's last answer.
  const [clientError, setClientError] = useState<string | null>(null);
  const [state, action, pending] = useActionState<State, FormData>(
    async (prev, data) => {
      const answer: State = await sell(prev, data);
      answer.unsure = isUnsure(prev, answer);
      if (answer.prices) change({ type: "prices", prices: answer.prices });
      if (answer.productId)
        change({
          type: "available",
          productId: answer.productId,
          available: answer.available ?? 0,
        });
      if (!answer.unsure) setPaying(false);
      return answer;
    },
    {},
  );
  const canSend = useSendOnce(state);
  // The invoice's id, made once: trying again can't sell twice.
  const id = useRef<string>(undefined);

  const root = useRef<HTMLDivElement>(null);
  const focusScan = () => focusScanBox(root.current);
  const focusCart = () => focusFirstProblem(root.current);
  // Refused: only now is the cart open again, with the problem marked.
  useEffect(() => {
    if (state.formError && !state.unsure) focusFirstProblem(root.current);
  }, [state]);

  const unsure = paying && !pending && state.unsure === true;
  const frozen = pending || unsure;
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const total = documentTotal(
    cart.lines.flatMap(({ qty, unit, unitPrice }) => {
      const read = readQty(qty, unit);
      return read.ok ? [{ qty: read.qty, unitPrice }] : [];
    }),
  );
  const problem =
    cart.lines.length === 0
      ? "linesRequired"
      : cart.lines.some(lineProblem)
        ? "fixLines"
        : null;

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

  function pay() {
    if (!ready || frozen) return;
    setClientError(problem ?? "");
    if (problem) focusCart();
    else setPaying(true);
  }

  function takeCash() {
    // A scan is still on its way: it belongs to this sale.
    if (scanning > 0 || problem || !canSend()) return;
    const data = new FormData();
    data.set("shopId", shopId);
    data.set(
      "sale",
      JSON.stringify({
        id: (id.current ??= crypto.randomUUID()),
        lines: cart.lines.map(({ productId, qty, unit }) => {
          const read = readQty(qty, unit);
          return { productId, qty: read.ok ? read.qty : 0 };
        }),
        total,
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
        pay();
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
              change(next);
              if (next.type === "remove") focusScan(); // its button is gone
            }}
            onDone={focusScan}
          />
        </fieldset>
        <p
          role="status"
          className="flex flex-wrap items-baseline justify-between gap-x-3 border-t pt-4 font-bold"
        >
          <span className="text-lg">{t("form.total")}</span>
          <bdi className="text-4xl tabular-nums">{money(total)}</bdi>
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {["noAnswer", "generic"].includes(error)
              ? t("errors.unsure")
              : t(`errors.${error}`, {
                  name: shortName,
                  available: state.available ?? 0,
                  total: money(total),
                })}
          </p>
        )}
        <SaveBar>
          {paying ? (
            <div
              role="group"
              aria-label={t("quick.payTitle", { total: money(total) })}
              className="flex flex-1 flex-wrap gap-2"
            >
              {/* Not disabled while saving: it would lose the focus. One tap
                  is one sale anyway (useSendOnce, and the sale's id). */}
              <Button
                autoFocus
                className="h-14 flex-1 text-lg"
                aria-disabled={pending || scanning > 0}
                onClick={takeCash}
              >
                {pending
                  ? t("quick.saving")
                  : scanning > 0
                    ? t("form.searching")
                    : unsure
                      ? t("quick.again")
                      : t("quick.cash")}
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
              onClick={pay}
            >
              {t("quick.pay")}
            </Button>
          )}
        </SaveBar>
      </section>
    </div>
  );
}
