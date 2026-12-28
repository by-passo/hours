import { z } from "zod";

// Bound the decoded file and the combined JSON request separately. A single
// import can contain thousands of invoices. Larger archives can resume later.
export const maxPdfBytes = 4 * 1024 * 1024;
export const maxPdfBase64 = 4 * Math.ceil(maxPdfBytes / 3);
export const maxImportBase64 = 2 * maxPdfBase64;

// Clockify can return a successful HTTP response containing an error page.
// Check the file boundaries both before staging and on the server. Treat the
// contents as untrusted even after this check and offer downloads only.
export function validPdfData(data: unknown): data is string {
  if (typeof data !== "string" || data.length > maxPdfBase64 || !data.startsWith("JVBERi0")) return false;
  try {
    const raw = atob(data);
    return (
      raw.length <= maxPdfBytes &&
      /^%PDF-\d\.\d/.test(raw) &&
      raw.slice(-1024).trimEnd().endsWith("%%EOF") &&
      btoa(raw) === data
    );
  } catch {
    return false;
  }
}

export const invoicePdf = z.strictObject({
  sourceId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  data: z.string().refine(validPdfData)
});
export type InvoicePdf = z.infer<typeof invoicePdf>;
