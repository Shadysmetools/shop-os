import type { Role } from "@/lib/permissions";

// T-SAL-5: who may give which discount (PRD 04 hint 2, ADR 0004 "Strategy").
// Today one rule, D1: over 20% only the owner. If a shop wants 15% one day,
// only this file and its SQL twin (private.discount_over_limit) change.
//
// This is what the screens say beforehand. The database decides.

export interface DiscountPolicy {
  /** discountPct: from biggestDiscount() in pricing.ts. */
  check(discountPct: number, role: Role): "ok" | "needs_approval";
}

export class OwnerApprovesOver implements DiscountPolicy {
  constructor(readonly limit: number) {}
  check(discountPct: number, role: Role) {
    return discountPct > this.limit && role !== "owner"
      ? "needs_approval"
      : "ok";
  }
}

export const discountPolicy: DiscountPolicy = new OwnerApprovesOver(20);
