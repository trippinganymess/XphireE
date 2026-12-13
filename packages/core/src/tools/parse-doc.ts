import { getDocumentProxy } from "unpdf";

export async function extractPdf(body: Uint8Array): Promise<string> {
  // PDF.js can transfer the supplied buffer to its worker. Keep the snapshot's bytes intact.
  const doc = await getDocumentProxy(Uint8Array.from(body), {
    useSystemFonts: false, useWorkerFetch: false, enableXfa: false,
    disableFontFace: true, disableAutoFetch: true, disableRange: true, disableStream: true, verbosity: 0
  });
  try {
    if (doc.numPages > 200) throw new Error("PDF exceeds the page limit.");
    const pages: string[] = [];
    let length = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.flatMap((item) => "str" in item ? [item.str + (item.hasEOL ? "\n" : " ")] : []).join("").trim();
      length += text.length;
      if (length > 2_000_000) throw new Error("PDF exceeds the extracted text limit.");
      pages.push(`[Page ${number}]\n${text}`);
      page.cleanup();
    }
    return pages.join("\n\n");
  } finally {
    await doc.loadingTask.destroy();
  }
}
