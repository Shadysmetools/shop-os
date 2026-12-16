/**
 * The shop's logo for the PDF: a small PNG. PDFs can't hold WebP, which shops
 * may upload, and a 2 MB picture would make every invoice slow to send.
 * Null if the file can't be read: an invoice without a logo beats no invoice.
 */
export async function logoForPdf(file: Uint8Array): Promise<Buffer | null> {
  try {
    // Loaded here, so that a problem with it costs the logo, not the invoice.
    const { default: sharp } = await import("sharp");
    // Far more than any logo: a small file can hold a huge picture.
    return await sharp(file, { limitInputPixels: 50_000_000 })
      .rotate() // a phone photo says in its data which side is up
      .resize({
        width: 400,
        height: 400,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  } catch (error) {
    console.error("logoForPdf failed", error instanceof Error && error.message);
    return null;
  }
}
