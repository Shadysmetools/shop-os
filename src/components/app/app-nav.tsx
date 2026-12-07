import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { can, type Action, type Role } from "@/lib/permissions";

// The /app menu. Each item names the action it needs, and can() decides
// whether this role sees it. Hiding is only for clarity: each page checks
// again on the server, and the database checks with RLS.
const items: { href: string; label: string; action?: Action }[] = [
  { href: "/app", label: "dashboard" },
  { href: "/app/products", label: "products", action: "products.view" },
  { href: "/app/staff", label: "staff", action: "staff.manage" },
  { href: "/app/settings", label: "settings", action: "settings.manage" },
];

export async function AppNav({ role }: { role: Role | undefined }) {
  const t = await getTranslations("App.nav");
  const visible = items.filter((i) => !i.action || can(role, i.action));

  return (
    <nav aria-label={t("label")} className="flex gap-4 border-b px-4 py-2">
      {visible.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          {t(item.label)}
        </Link>
      ))}
    </nav>
  );
}
