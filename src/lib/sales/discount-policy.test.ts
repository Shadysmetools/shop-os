import { describe, expect, it } from "vitest";

import { roles } from "@/lib/permissions";
import { biggestDiscount } from "@/lib/pricing";

import { discountPolicy } from "./discount-policy";

// T-SAL-5, decision D1. The database has the same rule (discount_over_limit).
describe("discountPolicy", () => {
  it.each([
    [0, "ok"],
    [19.99, "ok"],
    [20, "ok"],
    [20.01, "needs_approval"],
    [25, "needs_approval"],
    [100, "needs_approval"],
  ])("a cashier or manager gives %d%%: %s", (discount, answer) => {
    for (const role of ["cashier", "manager"] as const)
      expect(discountPolicy.check(discount, role)).toBe(answer);
  });

  it("the owner may give any discount", () => {
    expect(discountPolicy.check(100, "owner")).toBe("ok");
    expect(roles).toContain("owner");
  });

  it("line and whole-sale discounts count together", () => {
    const check = (line: number, sale: number) =>
      discountPolicy.check(
        biggestDiscount([{ discountPct: line }], sale),
        "cashier",
      );
    expect(check(10, 11.11)).toBe("ok"); // 19.999%
    expect(check(10, 11.12)).toBe("needs_approval"); // 20.008%
    expect(check(0, 20)).toBe("ok");
    expect(check(20, 0.01)).toBe("needs_approval");
  });
});
