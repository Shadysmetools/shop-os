import { can, type Action, type Role } from "@/lib/permissions";

// T-UX-3: the phone tab bar (bottom) and its More page. Desktop keeps the
// top menu (src/components/app/app-nav.tsx). Hiding is only for clarity:
// each page checks the role again on the server, and RLS in the database.
// Labels are keys under App.tabs / App.nav in messages/*.json.

type Item = { href: string; label: string; action?: Action };

const tabItems: Item[] = [
  { href: "/app", label: "home" },
  { href: "/app/products", label: "products", action: "products.view" },
  { href: "/app/low-stock", label: "stock", action: "products.manage" },
  { href: "/app/more", label: "more" },
];

// The pages that have no tab of their own: listed on More.
const moreItems: Item[] = [
  { href: "/app/quick-sale", label: "quickSale", action: "sales.create" },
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

const allowed = (role: Role | undefined) => (item: Item) =>
  !item.action || can(role, item.action);

export const tabs = (role: Role | undefined) => tabItems.filter(allowed(role));

export const moreLinks = (role: Role | undefined) =>
  moreItems.filter(allowed(role));

/** Home only on /app itself; the others also for their sub pages; More
 *  also for the pages listed on it. */
export function tabIsActive(pathname: string, href: string) {
  const under = (base: string) =>
    pathname === base || pathname.startsWith(`${base}/`);
  if (href === "/app") return pathname === "/app";
  if (href === "/app/more")
    return under(href) || moreItems.some((item) => under(item.href));
  return under(href);
}
