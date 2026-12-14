import type { ComponentProps } from "react";

import { SameShopCheck } from "@/components/app/same-shop";
import { getMyMembership } from "@/lib/auth";
import { cn } from "@/lib/utils";

const pageWidth = {
  // Lists and tables: the whole container.
  full: "",
  // Pages with a list plus forms (Staff, Product): readable rows.
  wide: "mx-auto max-w-3xl",
  // Forms: centred, never wider than 36rem.
  form: "mx-auto max-w-xl",
  // One short form or a choice list.
  narrow: "mx-auto max-w-md",
} as const;

// The outside of every /app page: its width and spacing (page-layout.tsx),
// and the check that the header names the same shop as this page
// (same-shop.tsx). Server only, so it can ask which shop is open.
export async function Page({
  size = "full",
  className,
  ...props
}: ComponentProps<"div"> & { size?: keyof typeof pageWidth }) {
  const membership = await getMyMembership();

  return (
    <>
      <SameShopCheck shopId={membership?.shop.id ?? null} />
      <div
        className={cn("w-full space-y-6", pageWidth[size], className)}
        {...props}
      />
    </>
  );
}
