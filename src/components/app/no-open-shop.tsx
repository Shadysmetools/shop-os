import { ChooseShop } from "@/components/app/choose-shop";
import { NoShop } from "@/components/app/no-shop";
import type { Membership } from "@/lib/auth";

// What /app shows when no shop is open. With 2+ shops: choose one
// (T-ACC-15). With none: an owner removed you, or your invite isn't
// accepted yet (T-ACC-14).
export function NoOpenShop({ memberships }: { memberships: Membership[] }) {
  return memberships.length > 1 ? (
    <ChooseShop memberships={memberships} />
  ) : (
    <NoShop />
  );
}
