import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";

// T-PUR-1: the PDF of a purchase order, to send to the supplier. Plain links,
// not <Link>: that one would make the PDF before anybody asks for it.
export function PurchaseOrderLinks({ id }: { id: string }) {
  const t = useTranslations("Purchases.pdf");
  const className = buttonVariants({ variant: "outline" });
  return (
    <>
      {/* A new tab, so the order stays open. */}
      <a
        href={`/app/purchases/${id}/share`}
        target="_blank"
        rel="noopener"
        className={className}
      >
        {t("share")}
      </a>
      <a href={`/app/purchases/${id}/pdf`} className={className}>
        {t("download")}
      </a>
    </>
  );
}
