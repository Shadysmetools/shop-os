"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { SearchPicker } from "@/components/sales/search-picker";
import { Button } from "@/components/ui/button";
import { displayPhone } from "@/lib/contacts/normalize-phone";
import { findCustomersAction } from "@/lib/sales-actions";

export type Customer = { id: string; name: string };

// Find a customer by name or phone, or see who was chosen and change it. Used
// by the quotation form (T-SAL-1) and for "on account" (T-SAL-4).
export function CustomerPicker({
  customer,
  onPick,
  error,
}: {
  customer: Customer | null;
  onPick: (customer: Customer | null) => void;
  error?: string;
}) {
  const t = useTranslations("Sales");
  const [changing, setChanging] = useState(false); // tapped "Change customer"
  if (customer)
    return (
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
            onPick(null);
          }}
        >
          {t("form.change")}
        </Button>
      </div>
    );
  return (
    <SearchPicker
      name="customerSearch"
      label={t("form.findCustomer")}
      error={error}
      autoFocus={changing}
      find={findCustomersAction}
      onPick={onPick}
      texts={{
        searching: t("form.searching"),
        found: t("form.found"),
        failed: t("errors.searchFailed"),
        none: t("form.noCustomers"),
      }}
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
  );
}
