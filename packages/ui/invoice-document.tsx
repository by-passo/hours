import { component$, Fragment, useConstant, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import { invoiceLink } from "../billing/instructions.ts";
import type { PublicLine } from "../billing/presentation.ts";
import type { InvoiceDraft } from "../contracts/index.ts";
import type { InvoiceSection, PaymentLink } from "../contracts/invoice.ts";
import { duration } from "../tracking/index.ts";
import { money } from "./common.tsx";
import { CaretDown, CaretUp, DotsSixVertical, Icon, Pencil, Plus } from "./icon.tsx";
import { paymentLabel, paymentStyle } from "./payment-button.tsx";
import { Tooltip } from "./tooltip.tsx";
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
  summary?: string;
  // Prices are minor units per hour. Display the supplied minor-unit amounts, never recalculate them.
  lines: readonly PublicLine[];
  total: number;
  note?: string;
  instructions: string;
  instructionLanguage?: InvoiceDraft["instructionLanguage"];
  paymentLinks?: PaymentLink[];
  instructionIndex?: number;
  order?: InvoiceSection[];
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

export const defaultOrder: InvoiceSection[] = ["work", "note", "instructions"];
export type DocumentEditor = {
  address$: (party: "issuer" | "client") => void;
  note$: (text: string) => void;
  focus$: (area: "description" | "instructions" | number) => void;
  move$: (from: string, to: string) => void;
};

export function paymentBlocks(count: number, index = 0) {
  const items = Array.from({ length: count }, (_, n) => String(n));
  items.splice(index, 0, "text");
  return items;
}

function tools(edit: DocumentEditor, list: string[], key: string, name: string) {
  const index = list.indexOf(key);
  if (list.length < 2 || index < 0) return null;
  return (
    <span class="paper-tools">
      <Icon icon={DotsSixVertical} size={13} />
      {index > 0 && (
        <Tooltip tip={`Move ${name} up`} onClick$={() => edit.move$(key, list[index - 1])}>
          <Icon icon={CaretUp} size={13} />
        </Tooltip>
      )}
      {index < list.length - 1 && (
        <Tooltip tip={`Move ${name} down`} onClick$={() => edit.move$(key, list[index + 1])}>
          <Icon icon={CaretDown} size={13} />
        </Tooltip>
      )}
    </span>
  );
}

const sectionNames = { work: "work", note: "note", instructions: "payment instructions" };

const NoteEditor = component$(
  ({ text, change$, done$ }: { text: string; change$: (text: string) => void; done$: () => void }) => {
    // Let the browser own the caret. Echoing the trimmed draft back into
    // the textarea on each save would erase spaces during typing.
    const initial = useConstant(() => text);
    const field = useSignal<HTMLTextAreaElement>();
    useVisibleTask$(
      () => {
        field.value?.focus();
      },
      { strategy: "document-ready" }
    );
    return (
      <div class="paper-control note-edit">
        <textarea
          ref={field}
          aria-label="Note to client"
          rows={3}
          maxLength={700}
          value={initial}
          onInput$={(_, el) => change$(el.value)}
          onKeyDown$={(event) => {
            if (event.key === "Escape") done$();
          }}
        />
        <button onClick$={done$}>Done</button>
      </div>
    );
  }
);

export const InvoiceDocument = component$(
  ({ invoice, edit }: { invoice: InvoiceDocumentModel; edit?: DocumentEditor }) => {
    const draft = invoice.draft || !invoice.number || !invoice.issued;
    const writing = useSignal(false);
    const links = invoice.paymentLinks ?? [];
    const pt = invoice.instructionLanguage === "pt";
    const sections = invoice.order ?? defaultOrder;
    const blocks = paymentBlocks(links.length, invoice.instructionIndex).filter(
      (key) => key !== "text" || invoice.instructions || (edit && !links.length)
    );
    function party(issuer: boolean) {
      const name = issuer ? invoice.issuer : invoice.recipient;
      const address = issuer ? invoice.issuerDetails : invoice.address;
      const content = (
        <Fragment key="identity">
          <strong>{name}</strong>
          {address && <p>{address}</p>}
        </Fragment>
      );
      if (!edit) return content;
      return (
        <Tooltip
          tip="Click to edit"
          aria-label={issuer ? "Edit bill from" : "Edit bill to"}
          class="paper-address"
          onClick$={() => edit.address$(issuer ? "issuer" : "client")}
        >
          <strong>{name}</strong>
          {address ? <span>{address}</span> : <span class="paper-control">Add billing address</span>}
        </Tooltip>
      );
    }
    function work() {
      return (
        <Fragment key="work">
          {invoice.servicePeriod && <p>Service period · {invoice.servicePeriod}</p>}
          {invoice.summary && <p class="invoice-public">{invoice.summary}</p>}
          {edit && (
            <Tooltip
              tip="Edit public description"
              class="paper-control paper-edit"
              onClick$={() => edit.focus$("description")}
            >
              <Icon icon={Pencil} size={13} />
            </Tooltip>
          )}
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
                  <td>{(line.prices ?? [line.price]).map((price) => money(price, invoice.currency)).join(" / ")}</td>
                  <td>{money(line.amount, invoice.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div class="invoice-total">
            <span>Total ({invoice.currency})</span>
            <strong>{money(invoice.total, invoice.currency)}</strong>
          </div>
        </Fragment>
      );
    }
    function instructions() {
      return (
        <Fragment key="instructions">
          <h3>{pt ? "Instruções de pagamento" : "Payment instructions"}</h3>
          {blocks.map((key) => {
            const link = key === "text" ? undefined : links[Number(key)];
            const name = link ? paymentLabel(link, pt) : "instructions";
            const [before, after] = link?.template.split("{link}") ?? [];
            return (
              <div
                key={key}
                class="paper-payment"
                data-payment-block={edit ? key : undefined}
                draggable={!!edit}
                style={link ? paymentStyle(link.color) : undefined}
              >
                {edit && tools(edit, blocks, key, name)}
                {edit && (
                  <Tooltip
                    tip={`Edit ${name}`}
                    class="paper-control paper-edit"
                    onClick$={() => edit.focus$(link ? Number(key) : "instructions")}
                  >
                    <Icon icon={Pencil} size={13} />
                  </Tooltip>
                )}
                {link ? (
                  <p>
                    {before}
                    <a href={link.url} target="_blank" rel="noopener noreferrer">
                      {link.url}
                    </a>
                    {after}
                  </p>
                ) : (
                  <p>
                    {instructionText(invoice.instructions)}
                    {!invoice.instructions && edit && (
                      <button class="paper-control paper-add" onClick$={() => edit.focus$("instructions")}>
                        Add instructions
                      </button>
                    )}
                  </p>
                )}
              </div>
            );
          })}
        </Fragment>
      );
    }
    function note() {
      return (
        <Fragment key="note">
          {invoice.note && (
            <Fragment key="written">
              <h3>Note</h3>
              <p hidden={!!edit && writing.value} class="paper-note">
                {invoice.note}
              </p>
            </Fragment>
          )}
          {edit &&
            (writing.value ? (
              <NoteEditor
                key="editor"
                text={invoice.note ?? ""}
                change$={edit.note$}
                done$={() => (writing.value = false)}
              />
            ) : (
              <Tooltip
                class={invoice.note ? "paper-control paper-edit" : "paper-control paper-add"}
                tip={invoice.note ? "Edit note to client" : "Add a note to the client"}
                onClick$={() => (writing.value = true)}
              >
                <Icon icon={invoice.note ? Pencil : Plus} size={13} />
                {!invoice.note && "Add a note to the client"}
              </Tooltip>
            ))}
        </Fragment>
      );
    }
    return (
      <div class="invoice-document">
        {!draft && (
          <button type="button" class="primary" onClick$={() => window.print()}>
            Print / Save as PDF
          </button>
        )}
        <article class="invoice-paper" aria-label="Invoice preview" data-editable={edit ? "true" : undefined}>
          <header>
            <div>{party(true)}</div>
            <div>
              <h2>Invoice</h2>
              <p>{draft ? "Draft · Number assigned on issue" : invoice.number}</p>
            </div>
          </header>
          <dl>
            <div>
              <dt>Bill to</dt>
              <dd>{party(false)}</dd>
            </div>
            <div>
              <dt>Issue date</dt>
              <dd>{calendarDate(invoice.issued)}</dd>
              <dt>Due date</dt>
              <dd>{calendarDate(invoice.due)}</dd>
            </div>
          </dl>
          {sections.map((key) => {
            const empty =
              key === "note" ? !invoice.note : key === "instructions" && !invoice.instructions && !links.length;
            if (!edit && empty) return null;
            return (
              <div
                class={`paper-region paper-${key}-region`}
                key={key}
                data-empty={empty}
                data-document-block={edit ? key : undefined}
                draggable={!!edit && (key !== "note" || !writing.value)}
              >
                {edit && tools(edit, sections, key, sectionNames[key])}
                {key === "work" ? work() : key === "note" ? note() : instructions()}
              </div>
            );
          })}
        </article>
      </div>
    );
  }
);
