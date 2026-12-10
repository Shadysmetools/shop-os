"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { tabIsActive } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export type TabLink = {
  href: string;
  text: string;
  ariaLabel?: string;
  badge?: number;
};

// T-UX-3: the tabs of the phone tab bar. Client-side only to know which
// page is open (aria-current), like NavLinks on desktop.
export function TabLinks({ links }: { links: TabLink[] }) {
  const pathname = usePathname();
  return (
    <>
      {links.map((l) => {
        const active = tabIsActive(pathname, l.href);
        return (
          <li key={l.href} className="flex-1">
            <Link
              href={l.href}
              aria-current={active ? "page" : undefined}
              aria-label={l.ariaLabel}
              className={cn(
                // One line: the bar's height is --tabbar-h in globals.css.
                "flex min-h-14 items-center justify-center gap-1 border-t-2 px-1 text-sm whitespace-nowrap",
                active
                  ? "border-primary font-semibold text-primary"
                  : "border-transparent text-muted-foreground",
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
          </li>
        );
      })}
    </>
  );
}
