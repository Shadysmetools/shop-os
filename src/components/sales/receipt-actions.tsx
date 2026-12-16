"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { Button, buttonVariants } from "@/components/ui/button";

import { DownloadPdf } from "./download-pdf";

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
        <Button autoFocus onClick={() => window.print()}>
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
      {canPrint && <DownloadPdf id={id} />}
      <Link
        href={`/app/sales/${id}`}
        className={buttonVariants({ variant: "ghost" })}
      >
        {t("open")}
      </Link>
    </div>
  );
}
