import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { can, type Action, type Role } from "@/lib/permissions";

// The /app menu. Each item names the action it needs, and can() decides
// whether this role sees it. Hiding is only for clarity: each page checks
// again on the server, and the database checks with RLS.
const items: { href: string; label: string; action?: Action }[] = [
  { href: "/app", label: "dashboard" },
  { href: "/app/products", label: "products", action: "products.view" },
  { href: "/app/low-stock", label: "lowStock", action: "products.manage" },
  { href: "/app/staff", label: "staff", action: "staff.manage" },
  { href: "/app/settings", label: "settings", action: "settings.manage" },
];

// lowStockCount: open low-stock alerts (T-INV-4), shown as a badge on
// "Low stock". 0 or unknown: no badge.
export async function AppNav({
  role,
  lowStockCount = 0,
}: {
  role: Role | undefined;
  lowStockCount?: number;
}) {
  const t = await getTranslations("App.nav");
  const visible = items.filter((i) => !i.action || can(role, i.action));

  return (
    <nav aria-label={t("label")} className="flex gap-4 border-b px-4 py-2">
      {visible.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          // A screen reader hears "Low stock: 2 products", not "Low stock 2".
          aria-label={
            item.label === "lowStock" && lowStockCount > 0
              ? t("lowStockCount", { count: lowStockCount })
              : undefined
          }
        >
          {t(item.label)}
          {item.label === "lowStock" && lowStockCount > 0 && (
            <span
              aria-hidden="true"
              className="rounded-full bg-destructive px-1.5 text-xs font-semibold text-white"
            >
              {lowStockCount}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
