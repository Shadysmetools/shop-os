import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";

import { formatMoney } from "@/lib/format-money";
import { formatDateTime } from "@/lib/format-stock";
import {
  SUPPLIER_LIST_LIMIT,
  type SupplierBill,
  type SupplierPayment,
} from "@/lib/purchasing/supplier-accounts";

// T-PUR-4: the tabs "Bills" and "Payments" of a supplier (PRD 05), newest
// first. Owners and managers.
type Shown = { currency: string; locale: "ar" | "en" };

export async function SupplierBills({
  bills,
  currency,
  locale,
}: Shown & { bills: SupplierBill[] }) {
  const t = await getTranslations("Contacts.bills");
  return (
    <Records
      title={t("title")}
      empty={t("empty")}
      rows={bills.map((bill) => ({
        id: bill.id,
        name: <bdi>{bill.number}</bdi>,
        amount: formatMoney(bill.total, currency, locale),
        details: (
          <>
            <p>{formatDateTime(bill.at, locale)}</p>
            <p>
              {t("order")}{" "}
              <Link
                href={`/app/purchases/${bill.order.id}`}
                className="underline underline-offset-4"
              >
                <bdi>{bill.order.number}</bdi>
              </Link>
            </p>
          </>
        ),
      }))}
    />
  );
}

export async function SupplierPayments({
  payments,
  currency,
  locale,
}: Shown & { payments: SupplierPayment[] }) {
  const t = await getTranslations("Contacts.payments");
  const tMethods = await getTranslations("Sales.pay.methods");
  return (
    <Records
      title={t("title")}
      empty={t("empty")}
      rows={payments.map((payment) => ({
        id: payment.id,
        name: tMethods(payment.method),
        amount: formatMoney(payment.amount, currency, locale),
        details: (
          <>
            <p>{formatDateTime(payment.at, locale)}</p>
            {payment.byName && (
              <p>
                <bdi>{payment.byName}</bdi>
              </p>
            )}
            {payment.note && (
              <p className="wrap-anywhere">
                <bdi>{payment.note}</bdi>
              </p>
            )}
          </>
        ),
      }))}
    />
  );
}

async function Records({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: { id: string; name: ReactNode; amount: string; details: ReactNode }[];
}) {
  const t = await getTranslations("Contacts.statement");
  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="flex flex-col gap-2">
      <ul
        aria-label={title}
        className="divide-y rounded-xl border bg-card shadow-sm"
      >
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex items-start justify-between gap-3 px-4 py-3 text-sm"
          >
            <div className="min-w-0 text-muted-foreground">
              <p className="font-semibold text-foreground">{row.name}</p>
              {row.details}
            </div>
            <bdi className="shrink-0 text-base font-semibold tabular-nums">
              {row.amount}
            </bdi>
          </li>
        ))}
      </ul>
      {rows.length >= SUPPLIER_LIST_LIMIT && (
        <p className="text-xs text-muted-foreground">
          {t("latest", { count: SUPPLIER_LIST_LIMIT })}
        </p>
      )}
    </div>
  );
}
