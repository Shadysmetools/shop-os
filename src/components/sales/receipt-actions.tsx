"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { Button, buttonVariants } from "@/components/ui/button";

import { InvoiceLinks } from "./invoice-links";

// The logo is on the receipt (T-SAL-7), and Enter right after a sale is faster
// than a picture. Wait for it, but never more than 2 seconds. A second Enter
// meanwhile doesn't print a second receipt.
let printing = false;
async function print() {
  if (printing) return;
  printing = true;
  const logos = document.querySelectorAll<HTMLImageElement>("article img");
  const loaded = [...logos].map((logo) =>
    logo.decode().catch(() => {
      logo.hidden = true; // not a broken picture on paper
    }),
  );
  await Promise.race([
    Promise.all(loaded),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  window.print();
  printing = false;
}

// Under a receipt (T-SAL-3). Enter prints, F2 starts the next sale.
export function ReceiptActions({
  id,
  canPrint,
}: {
  id: string;
  canPrint: boolean;
}) {
  const t = useTranslations("Sales.quick");
  const router = useRouter();
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "F2") {
        event.preventDefault();
        router.push("/app/quick-sale");
      } else if (event.key.length === 1 && event.key !== " ") {
        // A product is scanned here: the Enter at its end must not print.
        (document.activeElement as HTMLElement | null)?.blur();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      {canPrint && (
        <Button autoFocus onClick={print}>
          {t("print")}
        </Button>
      )}
      <Link
        href="/app/quick-sale"
        aria-keyshortcuts="F2"
        className={buttonVariants({ variant: "outline" })}
      >
        {t("next")}
        <kbd
          aria-hidden="true"
          className="hidden text-muted-foreground md:inline"
        >
          F2
        </kbd>
      </Link>
      {canPrint && <InvoiceLinks id={id} />}
      <Link
        href={`/app/sales/${id}`}
        className={buttonVariants({ variant: "ghost" })}
      >
        {t("open")}
      </Link>
    </div>
  );
}
