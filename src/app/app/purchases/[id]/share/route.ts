import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth";
import { sharePurchaseOrder } from "@/lib/invoice-pdf/purchase-order-share";

// "Share on WhatsApp" on a purchase order (T-PUR-1): makes the link, then goes
// to WhatsApp with the supplier's chat. If that doesn't work, back to the
// order, which says so.
export async function GET(
  request: Request,
  { params }: RouteContext<"/app/purchases/[id]/share">,
) {
  // Here, not only inside: its redirect to the log-in page must not be caught.
  await requireUser();
  const { id } = await params;
  let to: string | null;
  try {
    to = await sharePurchaseOrder(id);
  } catch (error) {
    console.error("sharePurchaseOrder failed", error);
    to = `/app/purchases/${encodeURIComponent(id)}?share=failed`;
  }
  if (!to) return new Response("Not found", { status: 404 });
  return NextResponse.redirect(new URL(to, request.url), {
    status: 303,
    headers: { "Cache-Control": "private, no-store" },
  });
}
