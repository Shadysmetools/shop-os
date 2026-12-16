import { getTranslations } from "next-intl/server";

import { TabLinks, type TabLink } from "@/components/app/tab-links";
import type { Role } from "@/lib/permissions";
import { tabs } from "@/lib/navigation";

// T-UX-3: the phone menu, a tab bar fixed to the bottom of the screen
// (one thumb). Hidden from md (768px) up, where the top menu (AppNav)
// shows instead: only one of the two is ever visible, so they share the
// name "Main menu". Plain links: works before the page is ready.
export async function TabBar({
  role,
  lowStockCount = 0,
  approvalsCount = 0,
}: {
  role: Role | undefined;
  lowStockCount?: number;
  approvalsCount?: number; // on More, where Approvals is (T-SAL-5)
}) {
  const t = await getTranslations("App");
  const badges: Record<string, { count: number; text: string }> = {
    stock: { count: lowStockCount, text: "nav.lowStockCount" },
    more: { count: approvalsCount, text: "nav.approvalsCount" },
  };
  const links: TabLink[] = tabs(role).map((tab) => {
    const { count: badge, text } = badges[tab.label] ?? { count: 0, text: "" };
    return {
      href: tab.href,
      text: t(`tabs.${tab.label}`),
      // Starts with the visible word, so saying "Stock" still matches for
      // voice control: "Stock, Low stock: 2 products".
      ariaLabel:
        badge > 0
          ? `${t(`tabs.${tab.label}`)}, ${t(text, { count: badge })}`
          : undefined,
      badge,
    };
  });

  return (
    <nav
      data-tabbar
      aria-label={t("nav.label")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
    >
      <ul className="flex">
        <TabLinks links={links} />
      </ul>
    </nav>
  );
}
