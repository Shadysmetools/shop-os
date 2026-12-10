import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import type { Membership } from "@/lib/auth";
import { chooseShopAction } from "@/lib/shop-actions";

// T-ACC-15: someone in two or more shops who hasn't picked one yet (right
// after logging in, or their choice is no longer theirs) sees this on every
// /app page. One button per shop; the choice is remembered.
export async function ChooseShop({
  memberships,
}: {
  memberships: Membership[];
}) {
  const t = await getTranslations("App.chooseShop");
  const tRoles = await getTranslations("Staff.roles");

  return (
    <div className="flex max-w-md flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("body")}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {memberships.map((m) => (
          <li key={m.shop.id}>
            <form action={chooseShopAction}>
              <input type="hidden" name="shopId" value={m.shop.id} />
              <Button
                type="submit"
                variant="outline"
                className="h-auto w-full flex-col items-start gap-0.5 py-3 text-start"
              >
                <span className="font-semibold">{m.shop.name}</span>
                <span className="text-sm font-normal text-muted-foreground">
                  {t("as", { role: tRoles(m.role) })}
                </span>
              </Button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
