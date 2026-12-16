import { describe, expect, it } from "vitest";

import { salesStatuses, transition, type SalesType } from "./sales-status";

// T-SAL-1: every pair of statuses, for every type. What isn't listed here is
// refused. The database has the same list (checked in the *.db.test.ts).
const allowed = [
  "quotation: draft → converted",
  "quotation: draft → cancelled",
  "quotation: converted → draft", // the owner said no, or it was taken back
  "order: pending → confirmed", // the owner approved the discount
  "order: pending → cancelled",
  "order: confirmed → invoiced",
  "order: confirmed → cancelled",
  "order: invoiced → confirmed", // its invoice was cancelled
  "invoice: posted → cancelled",
];

const pairs = (Object.keys(salesStatuses) as SalesType[]).flatMap((type) =>
  salesStatuses[type].flatMap((from) =>
    // Every status of every type: an order can't become "posted" either.
    [...new Set(Object.values(salesStatuses).flat())].map(
      (to) => [type, from, to] as const,
    ),
  ),
);

describe("transition", () => {
  it.each(pairs)("%s: %s → %s", (type, status, to) => {
    const document = { type, status, number: "X-0001" };
    const result = transition(document, to);
    if (allowed.includes(`${type}: ${status} → ${to}`))
      expect(result).toEqual({
        ok: true,
        document: { ...document, status: to },
      });
    else expect(result).toEqual({ ok: false, error: "illegalMove" });
    expect(document.status).toBe(status); // the original isn't changed
  });

  it("the list above is complete", () => {
    expect(
      pairs.filter(([type, status, to]) => transition({ type, status }, to).ok),
    ).toHaveLength(allowed.length);
  });
});
