import { maxPdfBase64, validPdfData, type InvoicePdf } from "../contracts/invoice-pdf.ts";

// The export endpoint declares bytes without a specific media type. Keep a
// binary response intact and also accept a base64 string. Never stage HTML,
// error messages or arbitrary provider JSON.
export async function readInvoicePdf(response: Response) {
  const limit = maxPdfBase64 + 2;
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  let raw = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (raw.length + value.length > limit) {
      await reader.cancel();
      return;
    }
    for (let start = 0; start < value.length; start += 8192) {
      raw += String.fromCharCode(...value.subarray(start, start + 8192));
    }
  }
  const data = raw.startsWith("%PDF-") ? btoa(raw) : raw.trim().replace(/^"([^"]*)"$/, "$1");
  return validPdfData(data) ? data : undefined;
}

// IndexedDB can keep these blobs on disk. Only materialize the base64 text
// for the batch being confirmed. Older saved previews contain plain strings.
export type StagedPdf = { sourceId: string; data: Blob | string };

export function preparePdfs(files: StagedPdf[]): Promise<InvoicePdf[]> {
  return Promise.all(
    files.map(async ({ sourceId, data }) => ({
      sourceId,
      data: typeof data === "string" ? data : await data.text()
    }))
  );
}

export async function readInvoicePdfs(
  ids: string[],
  load: (id: string) => Promise<string | undefined>,
  signal: AbortSignal,
  warnings: string[],
  progress?: (message: string, completed: number) => void
) {
  const pdfs: StagedPdf[] = [];
  for (const [index, sourceId] of ids.entries()) {
    progress?.(`Reading invoice PDFs · ${index + 1} of ${ids.length}`, 85 + Math.floor((13 * index) / ids.length));
    try {
      const data = await load(sourceId);
      if (data) pdfs.push({ sourceId, data: new Blob([data]) });
    } catch {
      // Quota and connection failures can affect the whole archive. Preserve
      // the files already read, but never turn a cancel into a partial import.
      signal.throwIfAborted();
      break;
    }
  }
  signal.throwIfAborted();
  const missing = ids.length - pdfs.length;
  if (missing)
    warnings.push(
      `${missing} invoice PDF${missing === 1 ? "" : "s"} unavailable. The invoice records will still import. PDFs must be 4 MB or smaller.`
    );
  return pdfs;
}
