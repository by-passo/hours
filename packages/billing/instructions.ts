import type { Invoice, InvoiceDraft } from "../contracts/index.ts";

// A portal bookmark is an access credential for a client, not a link to
// one bill. Never turn it into a public payment or time-report link.
export const hasPortalCredential = (text: string) => /\/portal\/?(?:\?[^\s#]*)?#\S/i.test(text);

export function containsPortalLink(invoice: Invoice | InvoiceDraft) {
  const lines = "entries" in invoice ? invoice.entries : invoice.lines;
  return (
    hasPortalCredential(invoice.instructions) ||
    hasPortalCredential(invoice.note ?? "") ||
    hasPortalCredential(invoice.description) ||
    lines.some((line) => hasPortalCredential(line.description ?? "")) ||
    !!invoice.descriptionParts?.some((part) => typeof part === "string" && hasPortalCredential(part))
  );
}

export function invoiceLink(text: string) {
  if (!/^https:\/\/[^\s\\]+$/i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return !url.username && !url.password && !hasPortalCredential(url.href);
}
