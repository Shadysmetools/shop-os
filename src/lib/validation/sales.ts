import { z } from "zod";

import { salesTypes } from "@/lib/sales/sales-status";
import { firstValue, pageParam } from "@/lib/validation/products";

// T-SAL-1: the sales list's address, ?type=order&page=2. Anyone can type
// anything there: a bad value falls back to quotations, page 1.
export const SALES_PAGE_SIZE = 25;
export const salesListSchema = z.object({
  type: z.preprocess(firstValue, z.enum(salesTypes).catch("quotation")),
  page: pageParam,
});

/** The id in /app/sales/[id]: checked before it goes into a query. */
export const saleIdParam = z.uuid();
