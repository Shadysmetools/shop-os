import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth";
import { shareInvoice } from "@/lib/invoice-pdf/share-invoice";

// "Share on WhatsApp" on an invoice (T-SAL-7): makes the link, then goes to
// WhatsApp. If that doesn't work, back to the invoice, which says so.
export async function GET(
  request: Request,
  { params }: RouteContext<"/app/sales/[id]/share">,
) {
  // Here, not only inside: its redirect to the log-in page must not be caught.
  await requireUser();
  const { id } = await params;
  let to: string | null;
  try {
    to = await shareInvoice(id);
  } catch (error) {
    console.error(
      "shareInvoice failed",
      error instanceof Error && error.message,
    );
    to = `/app/sales/${encodeURIComponent(id)}?share=failed`;
  }
  if (!to) return new Response("Not found", { status: 404 });
  return NextResponse.redirect(new URL(to, request.url), {
    status: 303,
    headers: { "Cache-Control": "private, no-store" },
  });
}
