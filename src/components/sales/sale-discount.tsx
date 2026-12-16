import { useTranslations } from "next-intl";

import { formatPercent } from "@/lib/format-money";
import { documentTotal } from "@/lib/pricing";

/** "−25%" next to a line's price (T-SAL-5); nothing without a discount. */
export function LineDiscount({ pct }: { pct: number }) {
  if (!pct) return null;
  return (
    <>
      {" "}
      <bdi dir="ltr">−{formatPercent(pct)}</bdi>
    </>
  );
}

// The discount on the whole sale, above the total: the lines together (with
// their own discounts), then what comes off. Nothing without one.
export function SaleDiscount({
  lines,
  discountPct,
  money,
}: {
  lines: { qty: number; unitPrice: number; discountPct?: number }[];
  discountPct: number;
  money: (amount: number) => string;
}) {
  const t = useTranslations("Sales");
  if (!discountPct) return null;
  const before = documentTotal(lines);
  const off = before - documentTotal(lines, discountPct);
  const row = "flex items-baseline justify-between gap-3";
  return (
    <div className="space-y-1">
      <p className={row}>
        <span>{t("detail.lines")}</span>
        <bdi className="tabular-nums">{money(before)}</bdi>
      </p>
      <p className={row}>
        <span>
          {t("discount.off", { percent: formatPercent(discountPct) })}
        </span>
        <bdi dir="ltr" className="tabular-nums">
          −{money(off)}
        </bdi>
      </p>
    </div>
  );
}
