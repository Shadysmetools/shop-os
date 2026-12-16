"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

// Scans that weren't added: unknown barcodes, and products there isn't enough
// of. Stays until somebody taps OK, because the next scan may already be on
// its way.
export function NotAdded({
  missed,
  short = [],
  onSeen,
}: {
  missed: string[];
  short?: { productId: string; name: string; available: number }[];
  onSeen: () => void;
}) {
  const t = useTranslations("Sales");
  if (missed.length + short.length === 0) return null;
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-xl border border-destructive px-4 py-2 text-sm text-destructive"
    >
      <div className="min-w-0 wrap-anywhere">
        {missed.length > 0 && (
          <p>{t("form.missed", { codes: missed.join(", ") })}</p>
        )}
        {short.map(({ productId, name, available }) => (
          <p key={productId}>
            {t("errors.notEnoughStock", { name, available })}
          </p>
        ))}
      </div>
      <Button type="button" variant="outline" className="h-11" onClick={onSeen}>
        {t("form.missedOk")}
      </Button>
    </div>
  );
}
