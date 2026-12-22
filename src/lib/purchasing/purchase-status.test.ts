import { describe, expect, it } from "vitest";

import {
  canEdit,
  canReceive,
  purchaseStatuses,
  transition,
  type PurchaseStatus,
} from "./purchase-status";

describe("purchase order status (PRD 05)", () => {
  const allowed: [PurchaseStatus, PurchaseStatus][] = [
    ["draft", "sent"],
    ["draft", "cancelled"],
    ["sent", "partially_received"],
    ["sent", "received"],
    ["sent", "cancelled"],
    ["partially_received", "received"],
    // Only the rest is cancelled: what arrived stays.
    ["partially_received", "cancelled"],
  ];

  it("allows only the moves of the PRD", () => {
    for (const from of purchaseStatuses)
      for (const to of purchaseStatuses) {
        const ok = allowed.some(([a, b]) => a === from && b === to);
        expect(transition({ status: from }, to), `${from} → ${to}`).toEqual(
          ok
            ? { ok: true, order: { status: to } }
            : { ok: false, error: "illegalMove" },
        );
      }
  });

  it("can be edited while it is a draft or sent, until something arrives", () => {
    expect(canEdit({ status: "draft", lines: [{ qtyReceived: 0 }] })).toBe(
      true,
    );
    expect(canEdit({ status: "sent", lines: [{ qtyReceived: 0 }] })).toBe(true);
    expect(canEdit({ status: "sent", lines: [{ qtyReceived: 0.5 }] })).toBe(
      false,
    );
    for (const status of [
      "partially_received",
      "received",
      "cancelled",
    ] as const)
      expect(canEdit({ status, lines: [] }), status).toBe(false);
  });
});

describe("canReceive (T-PUR-2)", () => {
  it("only while goods are expected: sent or partly received", () => {
    for (const [status, yes] of [
      ["draft", false],
      ["sent", true],
      ["partially_received", true],
      ["received", false],
      ["cancelled", false],
    ] as const)
      expect(canReceive({ status }), status).toBe(yes);
  });
});
