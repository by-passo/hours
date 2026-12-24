import type { Invoice, InvoiceDraft } from "../contracts/index.ts";
import { hasPortalCredential } from "../contracts/invoice.ts";
export { invoiceLink, hasPortalCredential } from "../contracts/invoice.ts";

export function containsPortalLink(invoice: Invoice | InvoiceDraft) {
  const lines = "entries" in invoice ? invoice.entries : invoice.lines;
  return (
    hasPortalCredential(invoice.instructions) ||
    hasPortalCredential(invoice.note ?? "") ||
    hasPortalCredential(invoice.address ?? "") ||
    hasPortalCredential(invoice.issuerDetails ?? "") ||
    hasPortalCredential(invoice.description) ||
    lines.some((line) => hasPortalCredential(line.description ?? "")) ||
    !!invoice.descriptionParts?.some((part) => typeof part === "string" && hasPortalCredential(part)) ||
    !!invoice.display?.rows.some((row) =>
      [row.label, row.description ?? "", row.tags ?? ""].some(hasPortalCredential)
    ) ||
    !!invoice.paymentLinks?.some((link) => [link.provider, link.url, link.template].some(hasPortalCredential))
  );
}

export function hasPaymentInstructions(invoice: Pick<Invoice, "instructions" | "paymentLinks">) {
  return (
    !!invoice.instructions || !!invoice.paymentLinks?.some((link) => link.kind === "payment" || link.kind === "pix")
  );
}
