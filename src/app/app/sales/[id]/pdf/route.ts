import { loadInvoicePdf } from "@/lib/invoice-pdf/load-invoice-pdf";

// "Download PDF" on an invoice (T-SAL-7).
export async function GET(
  _request: Request,
  { params }: RouteContext<"/app/sales/[id]/pdf">,
) {
  const invoice = await loadInvoicePdf((await params).id);
  if (!invoice) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(invoice.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${invoice.sale.number}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
