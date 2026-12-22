import { loadPurchaseOrderPdf } from "@/lib/invoice-pdf/purchase-order-share";

// "Download PDF" on a purchase order (T-PUR-1).
export async function GET(
  _request: Request,
  { params }: RouteContext<"/app/purchases/[id]/pdf">,
) {
  const loaded = await loadPurchaseOrderPdf((await params).id);
  if (!loaded) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(loaded.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${loaded.order.number}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
