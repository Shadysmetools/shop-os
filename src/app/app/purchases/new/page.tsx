import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import { PageHeader } from "@/components/app/page-layout";
import { PurchaseOrderForm } from "@/components/purchasing/purchase-order-form";
import { getMyMembership, requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { moneyDecimals, toMoneyInput } from "@/lib/pricing";
import { loadLowStock } from "@/lib/purchasing/load-low-stock";
import { lowStockOrders } from "@/lib/purchasing/low-stock-orders";
import { MAX_PURCHASE_LINES } from "@/lib/purchasing/purchase-form";
import { createClient } from "@/lib/supabase/server";

// A new purchase order (T-PUR-1). Owners and managers. ?low=<supplier id>
// (or "none") starts it with that supplier's low products: "Create purchase
// order" on the low-stock list.
export default async function NewPurchaseOrderPage({
  searchParams,
}: PageProps<"/app/purchases/new">) {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "products.manage"))
    return <NotAllowed />;

  const t = await getTranslations("Purchases.form");
  const locale = (await getLocale()) === "en" ? "en" : "ar";
  const decimals = moneyDecimals(membership.shop.currency);

  const { low } = await searchParams;
  let prefill;
  if (typeof low === "string") {
    const { items } = await loadLowStock(
      await createClient(),
      membership.shop.id,
      locale,
    );
    const order = lowStockOrders(items).find(
      (o) => (o.supplier?.id ?? "none") === low,
    );
    // Nothing low for it any more: an empty order, like "New".
    if (order)
      prefill = {
        supplier: order.supplier,
        lines: order.lines.slice(0, MAX_PURCHASE_LINES).map((line) => ({
          productId: line.productId,
          name: line.name,
          unit: line.unit,
          qty: String(line.qty),
          // No cost yet: typed by hand, not a 0.00 to send by mistake.
          cost: line.cost ? toMoneyInput(line.cost, decimals) : "",
        })),
      };
  }

  return (
    <Page size="form">
      <PageHeader
        title={t("newTitle")}
        description={prefill ? t("fromLowStock") : undefined}
      />
      <PurchaseOrderForm
        shopId={membership.shop.id}
        currency={membership.shop.currency}
        locale={locale}
        prefill={prefill}
      />
    </Page>
  );
}
