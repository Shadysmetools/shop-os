"use client";

import { useEffect, useRef, type ComponentProps } from "react";

import { Input } from "@/components/ui/input";

// The products search box. After a search the page reloads with the old
// text in the box. It's focused AND selected, so the next barcode scan (a
// scanner types like a keyboard) replaces the old code instead of being
// added after it.
export function ProductSearchInput(props: ComponentProps<typeof Input>) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  return <Input ref={ref} {...props} />;
}
