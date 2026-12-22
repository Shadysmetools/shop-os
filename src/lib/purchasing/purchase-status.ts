// T-PUR-1: a purchase order's statuses and the allowed changes (PRD 05).
// Anything not in this map is refused.
//
//   draft ──mark sent──▶ sent ──receive (T-PUR-2)──▶ partially_received ──▶ received
//                              └──────────receive all─────────────────────▶ received
//   draft, sent, partially_received ──cancel──▶ cancelled
//   (a partly received order keeps what arrived; only the rest is cancelled)
//
// The database has the same list (private.purchase_move_allowed) and refuses
// the rest, whoever asks. Change both together: a database test compares them.

const moves = {
  draft: ["sent", "cancelled"],
  sent: ["partially_received", "received", "cancelled"],
  partially_received: ["received", "cancelled"],
  received: [],
  cancelled: [],
} as const;

export type PurchaseStatus = keyof typeof moves;
export const purchaseStatuses = Object.keys(moves) as PurchaseStatus[];

/** The order with its new status, or "illegalMove". */
export function transition<O extends { status: PurchaseStatus }>(
  order: O,
  to: PurchaseStatus,
): { ok: true; order: O } | { ok: false; error: "illegalMove" } {
  return (moves[order.status] as readonly PurchaseStatus[]).includes(to)
    ? { ok: true, order: { ...order, status: to } }
    : { ok: false, error: "illegalMove" };
}

/** Lines can change while it is a draft or sent, until the first delivery. */
export function canEdit(order: {
  status: PurchaseStatus;
  lines: { qtyReceived: number }[];
}): boolean {
  return (
    (order.status === "draft" || order.status === "sent") &&
    order.lines.every((line) => line.qtyReceived === 0)
  );
}

/** T-PUR-2: goods can arrive while it is sent or partly received. */
export function canReceive(order: { status: PurchaseStatus }): boolean {
  return order.status === "sent" || order.status === "partially_received";
}
