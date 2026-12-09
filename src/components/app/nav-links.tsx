"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

export type NavLink = {
  href: string;
  text: string;
  ariaLabel?: string;
  badge?: number;
};

// "Home" is only active on /app itself; the others also for their sub pages.
function isActive(pathname: string, href: string) {
  return href === "/app"
    ? pathname === "/app"
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function NavLinks({ links }: { links: NavLink[] }) {
  const pathname = usePathname();
  return (
    <>
      {links.map((l) => {
        const active = isActive(pathname, l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            aria-label={l.ariaLabel}
            className={cn(
              "flex min-h-11 items-center gap-1 rounded-t-lg border-b-2 px-3 text-sm whitespace-nowrap",
              active
                ? "border-primary bg-primary-soft font-semibold text-primary-soft-foreground"
                : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {l.text}
            {l.badge ? (
              <span
                aria-hidden="true"
                className="rounded-full bg-danger px-1.5 text-xs font-semibold text-white"
              >
                {l.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </>
  );
}
