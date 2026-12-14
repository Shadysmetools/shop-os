import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import type { Membership } from "@/lib/auth";
import { chooseShopAction } from "@/lib/shop-actions";

// T-ACC-15: the header switcher, only for someone in two or more shops.
// A plain form (works without JavaScript): pick a shop, press Open.
export async function ShopSwitcher({
  memberships,
  currentId,
}: {
  memberships: Membership[];
  currentId: string;
}) {
  const t = await getTranslations("App.switcher");

  return (
    <form action={chooseShopAction} className="flex min-w-0 items-center gap-2">
      <label htmlFor="shop-switcher" className="sr-only">
        {t("label")}
      </label>
      {/* key: a new picker when the open shop changes. React applies
          defaultValue only once, so the old one could keep naming another
          shop than the open one. */}
      <select
        key={currentId}
        id="shop-switcher"
        name="shopId"
        defaultValue={currentId}
        className="h-11 min-w-0 truncate rounded-lg border border-input bg-transparent px-2.5 text-sm font-semibold md:h-8"
      >
        {memberships.map((m) => (
          <option key={m.shop.id} value={m.shop.id}>
            {m.shop.name}
          </option>
        ))}
      </select>
      <Button type="submit" variant="outline" size="sm">
        {t("open")}
      </Button>
    </form>
  );
}
