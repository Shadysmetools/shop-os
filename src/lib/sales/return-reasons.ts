/** T-SAL-6: why it came back. The same list as the check on sales_returns. */
export const returnReasons = [
  "faulty",
  "wrong_item",
  "changed_mind",
  "other",
] as const;
export type ReturnReason = (typeof returnReasons)[number];
