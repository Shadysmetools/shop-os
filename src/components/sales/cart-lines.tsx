"use client";

import { useTranslations } from "next-intl";

import { useHydrated } from "@/components/auth/use-hydrated";
import { DiscountBox } from "@/components/sales/discount-box";
import { LineDiscount } from "@/components/sales/sale-discount";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lineTotal } from "@/lib/pricing";
import { lineProblem, type CartChange, type CartLine } from "@/lib/sales/cart";
import { readDiscount, readQty } from "@/lib/sales/quotation-form";

// The lines of the quick sale's cart (T-SAL-3): name, − quantity +, total.
// Every button is at least 44px, for a finger on a tablet.
export function CartLines({
  lines,
  money,
  onChange,
  onDone,
}: {
  lines: CartLine[];
  money: (amount: number) => string;
  onChange: (change: CartChange) => void;
  onDone: () => void; // Enter in a quantity: back to scanning
}) {
  const t = useTranslations("Sales");
  const ready = useHydrated();
  if (lines.length === 0)
    return <p className="text-muted-foreground">{t("quick.empty")}</p>;
  return (
    <ul aria-label={t("quick.cart")} className="divide-y">
      {lines.map((line) => {
        const { productId, name, unit, unitPrice, available } = line;
        const read = readQty(line.qty, unit);
        const discount = readDiscount(line.discount ?? "");
        const pct = discount.ok ? discount.pct : 0;
        const problem = lineProblem(line);
        const wrongQty = problem && problem !== "invalidDiscount";
        const errorId = `qty-${productId}-error`;
        const set = (qty: string) => onChange({ type: "qty", productId, qty });
        return (
          <li key={productId} className="flex flex-col gap-2 py-3 first:pt-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">
                  <bdi>{name}</bdi>
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("form.each", {
                    price: money(unitPrice),
                    unit: t(`units.${unit}`),
                  })}
                  <LineDiscount pct={pct} />
                </p>
              </div>
              <Button
                variant="ghost"
                className="h-11"
                aria-label={t("form.removeOf", { name })}
                onClick={() => onChange({ type: "remove", productId })}
              >
                {t("form.remove")}
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  className="size-12 text-xl"
                  aria-label={t("quick.less", { name })}
                  disabled={!read.ok || read.qty <= 1}
                  onClick={() =>
                    read.ok && set(String(Number((read.qty - 1).toFixed(3))))
                  }
                >
                  −
                </Button>
                <Input
                  id={`qty-${productId}`}
                  aria-label={t("form.qtyOf", { name })}
                  aria-invalid={wrongQty ? true : undefined}
                  aria-describedby={wrongQty ? errorId : undefined}
                  dir="ltr"
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={20}
                  readOnly={!ready}
                  className="h-12 w-20 text-center md:h-12"
                  value={line.qty}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => set(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    if (!problem) onDone();
                  }}
                />
                <Button
                  variant="outline"
                  className="size-12 text-xl"
                  aria-label={t("quick.more", { name })}
                  onClick={() => onChange({ type: "add", product: line })}
                >
                  +
                </Button>
              </div>
              <bdi className="font-semibold tabular-nums">
                {read.ok ? money(lineTotal(read.qty, unitPrice, pct)) : "-"}
              </bdi>
            </div>
            <DiscountBox
              id={`discount-${productId}`}
              text={t("discount.add")}
              label={t("discount.of", { name })}
              value={line.discount ?? ""}
              errorId={problem === "invalidDiscount" ? errorId : undefined}
              onChange={(discount) =>
                onChange({ type: "discount", productId, discount })
              }
              onDone={onDone}
            />
            {problem && (
              <p id={errorId} className="text-sm text-destructive">
                {t(`errors.${problem}`, {
                  name,
                  available: Math.max(available, 0),
                })}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
