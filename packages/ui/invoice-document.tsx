import { component$ } from "@qwik.dev/core";
import { invoiceLink } from "../billing/instructions.ts";
import type { InvoiceDraft } from "../contracts/index.ts";
import { duration } from "../tracking/index.ts";
import { money } from "./common.tsx";
import "./invoice-document.css";

/** Public snapshot only. Dates are YYYY-MM-DD; the optional service period is a display label. */
export type InvoiceDocumentModel = {
  draft: boolean;
  issuer: string;
  issuerDetails?: string;
  recipient: string;
  address: string;
  number?: string;
  issued?: string;
  due: string;
  currency: string;
  servicePeriod?: string;
  // Prices are minor units per hour. Display the supplied minor-unit amounts, never recalculate them.
  lines: readonly { description: string; seconds: number; price: number; amount: number }[];
  total: number;
  note?: string;
  instructions: string;
  instructionLanguage?: InvoiceDraft["instructionLanguage"];
};

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function calendarDate(date?: string) {
  return date ? <time dateTime={date}>{dateFormat.format(new Date(date))}</time> : "Pending";
}

// A standalone HTTPS address remains visible on paper and clickable in
// browser-generated PDFs. Never interpret arbitrary user text as markup.
export function instructionText(text: string) {
  return text.split(/^(https:\/\/[^\s]+)$/gim).map((part, index) =>
    index % 2 && invoiceLink(part) ? (
      <a key={index} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    ) : (
      part
    )
  );
}

export const InvoiceDocument = component$(({ invoice }: { invoice: InvoiceDocumentModel }) => {
  const draft = invoice.draft || !invoice.number || !invoice.issued;
  return (
    <div class="invoice-document">
      {!draft && (
        <button type="button" class="primary" onClick$={() => window.print()}>
          Print / Save as PDF
        </button>
      )}
      <article class="invoice-paper" aria-label="Invoice preview">
        <header>
          <div>
            <strong>{invoice.issuer}</strong>
            {invoice.issuerDetails && <p>{invoice.issuerDetails}</p>}
          </div>
          <div>
            <h2>Invoice</h2>
            <p>{draft ? "Draft · Number assigned on issue" : invoice.number}</p>
          </div>
        </header>
        <dl>
          <div>
            <dt>Bill to</dt>
            <dd>
              <strong>{invoice.recipient}</strong>
              <p>{invoice.address}</p>
            </dd>
          </div>
          <div>
            <dt>Issue date</dt>
            <dd>{calendarDate(invoice.issued)}</dd>
            <dt>Due date</dt>
            <dd>{calendarDate(invoice.due)}</dd>
          </div>
        </dl>
        {invoice.servicePeriod && <p>Service period · {invoice.servicePeriod}</p>}
        <table aria-label="Invoice lines">
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col">Time</th>
              <th scope="col" aria-label="Hourly rate">
                Rate / h
              </th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={index}>
                <td>{line.description}</td>
                <td>{duration(line.seconds)}</td>
                <td>{money(line.price, invoice.currency)}</td>
                <td>{money(line.amount, invoice.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div class="invoice-total">
          <span>Total ({invoice.currency})</span>
          <strong>{money(invoice.total, invoice.currency)}</strong>
        </div>
        {invoice.note && (
          <section>
            <h3>Note</h3>
            <p>{invoice.note}</p>
          </section>
        )}
        {invoice.instructions && (
          <section>
            <h3>{invoice.instructionLanguage === "pt" ? "Instruções de pagamento" : "Payment instructions"}</h3>
            <p>{instructionText(invoice.instructions)}</p>
          </section>
        )}
      </article>
    </div>
  );
});
