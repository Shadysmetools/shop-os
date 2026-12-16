import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";

// T-SAL-7: the PDF of a posted invoice, to keep or to send. Plain links, not
// <Link>: that one would make the PDF before anybody asks for it.
export function InvoiceLinks({ id }: { id: string }) {
  const t = useTranslations("Sales.pdf");
  const className = buttonVariants({ variant: "outline" });
  return (
    <>
      {/* Makes the link, then goes on to WhatsApp. A new tab, so the sale
          stays open. */}
      <a
        href={`/app/sales/${id}/share`}
        target="_blank"
        rel="noopener"
        className={className}
      >
        {t("share")}
      </a>
      <a href={`/app/sales/${id}/pdf`} className={className}>
        {t("download")}
      </a>
    </>
  );
}
