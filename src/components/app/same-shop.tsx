"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from "react";

// T-ACC-15: the header and the page must be about the same shop. After a
// link click Next keeps the old header and fetches only the page. If the
// open shop changed meanwhile (switched in another tab, or I was removed
// from it), the header would name shop A while the page shows, and saves
// into, shop B. So the layout says which shop its header is for, each page
// says which shop it is for, and if they differ everything is fetched
// again. Both then come from one request, so they agree and it stops.
// Until then the page is inert: nothing can be pressed or typed in, so
// nothing is saved into B under A's name.

const HeaderShop = createContext<string | null>(null);

/** In the /app layout, around the page. null = no open shop. */
export function HeaderShopProvider({
  shopId,
  children,
}: {
  shopId: string | null;
  children: ReactNode;
}) {
  return <HeaderShop.Provider value={shopId}>{children}</HeaderShop.Provider>;
}

/** The <div> around every page (Page in page.tsx uses it). */
export function SameShop({
  shopId,
  ...props
}: ComponentProps<"div"> & { shopId: string | null }) {
  const headerShopId = useContext(HeaderShop);
  const differs = headerShopId !== shopId;
  const router = useRouter();

  useEffect(() => {
    if (differs) router.refresh();
  }, [differs, headerShopId, shopId, router]);

  return <div inert={differs} {...props} />;
}
