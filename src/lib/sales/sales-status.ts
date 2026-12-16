// T-SAL-1: the sales documents and their allowed status changes (PRD 04,
// ADR 0004 "State machine"). Anything not in this map is refused.
//
//   quotation  draft ──confirm──▶ converted     (makes an order)
//   order      pending ──the owner approves──▶ confirmed  (discount over 20%)
//              confirmed ──invoice──▶ invoiced  (makes an invoice)
//   invoice    posted
//   cancel     draft, pending, confirmed and posted ──▶ cancelled
//
// The database has the same list (private.sales_move_allowed) and refuses
// the rest, whoever asks. Change both together: a database test compares them.

const moves = {
  quotation: {
    draft: ["converted", "cancelled"],
    // The owner said no to its order's discount, or it was taken back.
    converted: ["draft"],
    cancelled: [],
  },
  order: {
    pending: ["confirmed", "cancelled"],
    confirmed: ["invoiced", "cancelled"],
    // Its invoice was cancelled: it can be invoiced again.
    invoiced: ["confirmed"],
    cancelled: [],
  },
  invoice: {
    posted: ["cancelled"],
    cancelled: [],
  },
} as const;

export type SalesType = keyof typeof moves;
export type SalesStatus = {
  [T in SalesType]: keyof (typeof moves)[T];
}[SalesType];

export const salesTypes = Object.keys(moves) as SalesType[];

/** Every status of each type. */
export const salesStatuses = Object.fromEntries(
  Object.entries(moves).map(([type, from]) => [type, Object.keys(from)]),
) as Record<SalesType, SalesStatus[]>;

/** The document with its new status, or "illegalMove". */
export function transition<D extends { type: SalesType; status: SalesStatus }>(
  document: D,
  to: SalesStatus,
): { ok: true; document: D } | { ok: false; error: "illegalMove" } {
  const from: Partial<Record<SalesStatus, readonly SalesStatus[]>> =
    moves[document.type];
  return from[document.status]?.includes(to)
    ? { ok: true, document: { ...document, status: to } }
    : { ok: false, error: "illegalMove" };
}
