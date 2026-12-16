import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";

// T-SAL-7. A plain link, not <Link>: that one would make the PDF before
// anybody asks for it.
export function DownloadPdf({ id }: { id: string }) {
  const t = useTranslations("Sales.pdf");
  return (
    <a
      href={`/app/sales/${id}/pdf`}
      className={buttonVariants({ variant: "outline" })}
    >
      {t("download")}
    </a>
  );
}
