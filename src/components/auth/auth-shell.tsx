import Link from "next/link";
import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/language-switcher";

type Props = {
  title: string;
  subtitle?: string;
  // Optional: /reset-password has no footer (the user is logged in there).
  footerText?: string;
  footerLink?: { href: string; label: string };
  children: ReactNode;
};

// Shared frame for /signup and /login: the AR / EN switch at the top (PRD 01,
// Sign up screen), then one centered column. Logical classes only (RTL-safe).
export function AuthShell({
  title,
  subtitle,
  footerText,
  footerLink,
  children,
}: Props) {
  return (
    <>
      <header className="flex justify-end px-4 py-4 sm:px-6">
        <LanguageSwitcher />
      </header>
      <main className="flex flex-1 flex-col items-center px-4 pb-12">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <div className="flex flex-col gap-1 text-center">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
          {footerText && footerLink && (
            <p className="text-center text-sm text-muted-foreground">
              {footerText}{" "}
              <Link
                href={footerLink.href}
                className="inline-flex min-h-11 items-center px-1 font-medium text-foreground underline underline-offset-4"
              >
                {footerLink.label}
              </Link>
            </p>
          )}
        </div>
      </main>
    </>
  );
}
