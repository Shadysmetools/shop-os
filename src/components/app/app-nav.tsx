import { getTranslations } from "next-intl/server";

import { Container } from "@/components/app/container";
import { NavLinks, type NavLink } from "@/components/app/nav-links";
import { can, type Action, type Role } from "@/lib/permissions";

// The /app menu. Each item names the action it needs, and can() decides
// whether this role sees it. Hiding is only for clarity: each page checks
// again on the server, and the database checks with RLS.
const items: { href: string; label: string; action?: Action }[] = [
  { href: "/app", label: "dashboard" },
  { href: "/app/quick-sale", label: "quickSale", action: "sales.create" },
  { href: "/app/products", label: "products", action: "products.view" },
  { href: "/app/low-stock", label: "lowStock", action: "products.manage" },
  { href: "/app/sales", label: "sales", action: "sales.create" },
  { href: "/app/reports", label: "reports", action: "sales.create" },
  {
    href: "/app/approvals",
    label: "approvals",
    action: "discounts.approveOver20",
  },
  { href: "/app/purchases", label: "purchases", action: "products.manage" },
  { href: "/app/contacts", label: "contacts", action: "contacts.manage" },
  { href: "/app/staff", label: "staff", action: "staff.manage" },
  { href: "/app/settings", label: "settings", action: "settings.manage" },
];

// lowStockCount: open low-stock alerts (T-INV-4), shown as a badge on
// "Low stock". approvalsCount: discounts that wait for the owner (T-SAL-5).
// 0 or unknown: no badge.
export async function AppNav({
  role,
  lowStockCount = 0,
  approvalsCount = 0,
}: {
  role: Role | undefined;
  lowStockCount?: number;
  approvalsCount?: number;
}) {
  const t = await getTranslations("App.nav");
  const visible = items.filter((i) => !i.action || can(role, i.action));

  const badges: Record<string, number> = {
    lowStock: lowStockCount,
    approvals: approvalsCount,
  };
  const links: NavLink[] = visible.map((item) => {
    const badge = badges[item.label] ?? 0;
    return {
      href: item.href,
      text: t(item.label),
      // A screen reader hears "Low stock: 2 products", not "Low stock 2".
      ariaLabel:
        badge > 0 ? t(`${item.label}Count`, { count: badge }) : undefined,
      badge,
    };
  });

  return (
    // Desktop (md and up). Phones get the bottom tab bar (TabBar, T-UX-3).
    <nav
      aria-label={t("label")}
      className="hidden border-b bg-card md:block print:hidden"
    >
      <Container className="flex gap-1 overflow-x-auto pt-1">
        <NavLinks links={links} />
      </Container>
    </nav>
  );
}
