import { component$, useConstant, useSignal } from "@qwik.dev/core";
import {
  find,
  hasCurrency,
  schemas,
  type BillingClient,
  type Entry,
  type Invoice,
  type InvoiceDraft,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { draftTotals, inPeriod, lineAmount } from "../../../packages/billing/index.ts";
import { shift, weekOf } from "../../../packages/billing/calendar.ts";
import { duration, localDay } from "../../../packages/tracking/index.ts";
import { money, now, target, type Send } from "../../../packages/ui/common.tsx";
import { ArrowLeft, ArrowRight, CalendarDots, Copy, Icon, Lock } from "../../../packages/ui/icon.tsx";
import { EmptyState, SectionHeading, SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { InvoiceDocument, type InvoiceDocumentModel } from "../../../packages/ui/invoice-document.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { workByClient } from "./invoice-overview.ts";

// Reservation identifiers belong to the editor, never the public document.
function documentLines(lines: Invoice["lines"], fallback: string) {
  return lines.map(({ description, price, seconds, amount }) => ({
    description: description ?? fallback,
    price,
    seconds,
    amount
  }));
}

export function sheet(w: Workspace, invoice: Invoice): InvoiceDocumentModel {
  const client = find(w.clients, invoice.client);
  return {
    draft: !invoice.number,
    issuer: invoice.issuer ?? w.issuer.name,
    recipient: invoice.recipient ?? client.name,
    address: invoice.address ?? client.address,
    issuerDetails: invoice.issuerDetails,
    due: invoice.due,
    issued: invoice.issued,
    number: invoice.number,
    servicePeriod: invoice.from && invoice.through ? `${invoice.from} – ${invoice.through}` : undefined,
    instructions: invoice.instructions,
    note: invoice.note,
    total: invoice.total,
    currency: invoice.currency,
    lines: documentLines(invoice.lines, invoice.description)
  };
}

type WorkRow = { entry: Entry; name: string; price: number; day: string; endDay: string };
function available(w: Workspace, client: string, draft?: Invoice): WorkRow[] {
  const rows: WorkRow[] = [];
  for (const { entry, project } of workByClient(w, draft?.id).get(client) ?? []) {
    if (!entry.rate) continue;
    rows.push({
      entry,
      name: project.name,
      price: find(project.rates, entry.rate).price,
      day: localDay(entry.start, w.issuer.zone),
      endDay: localDay(entry.end! - 1, w.issuer.zone)
    });
  }
  return rows.sort((a, b) => a.entry.start - b.entry.start);
}

function loadDraft(w: Workspace, client: string, rows: WorkRow[], invoice?: Invoice, initialProjectId?: string) {
  const today = localDay(now(), w.issuer.zone);
  const selected = invoice
    ? rows.filter((r) => r.entry.invoice === invoice.id)
    : initialProjectId
      ? rows.filter((r) => r.entry.project === initialProjectId)
      : rows;
  const last = w.invoices.find((i) => i.client === client);
  const customer = find(w.clients, client);
  return {
    from: invoice?.from ?? selected[0]?.day ?? today,
    through: invoice?.through ?? selected.at(-1)?.endDay ?? today,
    due: invoice?.due ?? shift(today, customer.terms ?? 10),
    description: invoice?.description ?? "",
    address: invoice?.address ?? (customer.address || last?.address || ""),
    issuerDetails: invoice?.issuerDetails ?? last?.issuerDetails ?? "",
    note: invoice?.note ?? "",
    instructions: invoice?.instructions ?? "",
    selected: selected.map((r) => r.entry.id),
    overrides: Object.fromEntries(
      selected.map(({ entry }) => [
        entry.id,
        invoice?.lines.find((line) => line.entryIds?.includes(entry.id))?.description ?? ""
      ])
    )
  };
}

const steps = [
  { value: "work", label: "Work" },
  { value: "payment", label: "Payment" },
  { value: "preview", label: "PDF preview" }
] as const;
const weekFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC"
});
type EditorProps = {
  w: Workspace;
  client: string;
  clients: BillingClient[];
  invoice?: Invoice;
  initialProjectId?: string;
  send: Send;
  payment?: boolean;
  changeClient$: (id: string) => void;
  close$: () => void;
  saved$: () => void;
};
export const InvoiceEditor = component$(
  ({ w, client, clients, invoice, initialProjectId, send, payment, changeClient$, close$, saved$ }: EditorProps) => {
    // Hold the original revisions during review. A background refresh must not
    // silently substitute a different duration, rate or draft for the selection.
    const { rows, draft, weeks, zone } = useConstant(() => {
      const rows = available(w, client, invoice);
      return {
        rows,
        draft: invoice ? target(invoice) : undefined,
        weeks: [...new Set(rows.map((r) => weekOf(r.day).from))],
        zone: w.issuer.zone
      };
    });
    const state = useSignal(() => loadDraft(w, client, rows, invoice, initialProjectId));
    const step = useSignal<(typeof steps)[number]["value"]>(payment ? "payment" : "work");
    const failure = useSignal("");
    const saving = useSignal(false);
    const edit = state.value;
    function patch(change: Partial<typeof edit>) {
      state.value = { ...state.value, ...change };
      failure.value = "";
    }
    const customer = find(w.clients.filter(hasCurrency), client);
    const today = localDay(now(), w.issuer.zone);
    // Preview and server use the same issuer-local start-date rule.
    const inRange = (from: string, through: string) => rows.filter((r) => inPeriod(r.entry, zone, from, through));
    const visible = inRange(edit.from, edit.through);
    const checkedIds = new Set(edit.selected);
    const selected = visible.filter((r) => checkedIds.has(r.entry.id));
    const continues = visible.filter((r) => r.endDay > edit.through);
    const startedBefore = rows.filter((r) => r.day < edit.from && r.endDay >= edit.from);
    const input: InvoiceDraft = {
      client,
      draft,
      from: edit.from,
      through: edit.through,
      due: edit.due,
      note: edit.note.trim(),
      issuerDetails: edit.issuerDetails.trim(),
      address: edit.address.trim(),
      instructions: edit.instructions.trim(),
      description: edit.description.trim() || edit.overrides[selected[0]?.entry.id]?.trim() || "",
      entries: selected.map(({ entry }) => ({
        ...target(entry),
        description: edit.overrides[entry.id]?.trim() || edit.description.trim()
      }))
    };
    let amounts: ReturnType<typeof draftTotals> = { lines: [], total: 0 };
    let problem = "";
    try {
      if (draft) find(w.invoices, draft.id, draft.revision);
      amounts = draftTotals(w, input);
    } catch {
      problem = "This work changed. Reopen the draft before saving.";
    }
    if (zone !== w.issuer.zone) problem = "The billing time zone changed. Reopen this editor to review service dates.";
    else if (!edit.from || !edit.through || edit.from > edit.through || edit.through > today)
      problem = "Check the service dates.";
    else if (!selected.length) problem = "Select at least one session.";
    else if (!problem && !amounts.total) problem = "Select work with a positive total.";
    else if (input.entries.some((e) => !e.description))
      problem = "Add a public description for every selected session.";
    else if (!input.address || !input.instructions || !input.due || input.due < today)
      problem = "Check the client address, payment instructions and due date under Payment.";
    else if (!schemas.save_invoice_draft.safeParse(input).success)
      problem = "Check all fields and select up to 500 sessions.";
    const preview: InvoiceDocumentModel = {
      draft: true,
      issuer: w.issuer.name,
      issuerDetails: input.issuerDetails,
      recipient: customer.name,
      address: input.address ?? "",
      issued: today,
      due: input.due,
      currency: customer.currency,
      note: input.note,
      instructions: input.instructions,
      servicePeriod: `${edit.from} – ${edit.through}`,
      lines: documentLines(amounts.lines, input.description),
      total: amounts.total
    };
    const count = selected.length;
    const totalSeconds = amounts.lines.reduce((s, l) => s + l.seconds, 0);
    const archive = useConstant(() => new Map(w.clockify?.time.map((r) => [r.id, r])));
    const original = selected.map((r) => archive.get(r.entry.id)?.amount);
    const difference =
      amounts.lines.length && original.every((n) => n !== undefined)
        ? original.reduce((a, b) => a + b, 0) - amounts.total
        : 0;
    return (
      <div class="invoice-editor stack">
        <button class="invoice-back" aria-label="Back to invoices" disabled={saving.value} onClick$={close$}>
          <Icon icon={ArrowLeft} />
          Invoices
        </button>
        <SectionHeading
          level={1}
          title={draft ? "Edit draft" : "New invoice"}
          subtitle={`${customer.name} · ${customer.currency}`}
        >
          <SegmentedTabs label="Invoice steps" items={steps} value={step.value} onChange$={(v) => (step.value = v)} />
        </SectionHeading>
        <div class="invoice-summary">
          <div aria-live="polite">
            <small>
              {count} selected · {duration(totalSeconds)}
            </small>
            <strong>
              {money(amounts.total, customer.currency)} {customer.currency}
            </strong>
          </div>
          <div class="ui-actions">
            {step.value !== "preview" && (
              <button
                aria-label={step.value === "work" ? "Continue to payment" : "Continue to preview"}
                onClick$={() => (step.value = step.value === "work" ? "payment" : "preview")}
              >
                {step.value === "work" ? "Payment" : "Preview"} <Icon icon={ArrowRight} size={14} />
              </button>
            )}
            <button
              class="primary"
              disabled={saving.value}
              onClick$={async () => {
                if (problem) {
                  failure.value = problem;
                  return;
                }
                if (saving.value) return;
                saving.value = true;
                if (await send("save_invoice_draft", input)) saved$();
                saving.value = false;
              }}
            >
              {draft ? "Save changes" : "Save draft"}
            </button>
          </div>
        </div>
        {(failure.value || (step.value === "preview" && problem)) && <p role="alert">{failure.value || problem}</p>}
        {difference !== 0 && (
          <p class="invoice-rounding" role="status">
            Individual entries total {money(amounts.total + difference, customer.currency)}. This invoice is{" "}
            {money(Math.abs(difference), customer.currency)} {difference > 0 ? "lower" : "higher"}. Check the rates and
            grouping: we round once per public line, not once per session.
          </p>
        )}
        {step.value === "work" && (
          <section class="invoice-form" key="work">
            <div class="invoice-fields">
              <Select
                label="Client"
                showLabel
                value={client}
                disabled={!!draft || saving.value || clients.length <= 1}
                change$={(id) => {
                  if (confirm("Switch clients? This will clear the unsaved invoice.")) changeClient$(id);
                }}
                options={(draft || !clients.some((c) => c.id === client) ? [customer] : clients).map((c) => ({
                  id: c.id,
                  label: `${c.name} · ${c.currency}`
                }))}
              />
              <label>
                From
                <input type="date" value={edit.from} max={today} onChange$={(_, el) => patch({ from: el.value })} />
              </label>
              <label>
                Through
                <input
                  type="date"
                  value={edit.through}
                  max={today}
                  onChange$={(_, el) => patch({ through: el.value })}
                />
              </label>
            </div>
            <div class="invoice-weeks" role="group" aria-label={`Service weeks in ${zone}`}>
              <small>
                <Icon icon={CalendarDots} size={14} />
                Weeks · {zone}
              </small>
              {weeks.map((from) => {
                const through = weekOf(from).through > today ? today : weekOf(from).through;
                if (from > through) return null;
                return (
                  <button
                    key={from}
                    aria-label={`${from} – ${through}`}
                    aria-pressed={from === edit.from && through === edit.through}
                    onClick$={() =>
                      patch({
                        from,
                        through,
                        selected: inRange(from, through)
                          .filter((r) => !!draft || !initialProjectId || r.entry.project === initialProjectId)
                          .map((r) => r.entry.id)
                      })
                    }
                  >
                    {weekFormat.formatRange(new Date(from), new Date(through))}
                  </button>
                );
              })}
            </div>
            {continues.length > 0 && (
              <p class="invoice-period-hint" role="status">
                {continues.length === 1 ? "One session starts" : `${continues.length} sessions start`} in this period
                and {continues.length === 1 ? "ends" : "end"} later. Selecting{" "}
                {continues.length === 1 ? "it bills its" : "them bills their"} full duration here, where{" "}
                {continues.length === 1 ? "it started" : "they started"}.
              </p>
            )}
            {startedBefore.length > 0 && (
              <p class="invoice-period-hint" role="status">
                {startedBefore.length === 1 ? "One session started" : `${startedBefore.length} sessions started`} before
                this period and {startedBefore.length === 1 ? "belongs" : "belong"} to the period where{" "}
                {startedBefore.length === 1 ? "it started" : "they started"}.
              </p>
            )}
            <label>
              Public description
              <input
                maxLength={300}
                placeholder="Default for selected work"
                value={edit.description}
                onInput$={(_, el) => patch({ description: el.value })}
              />
            </label>
            <small>
              Override lines below. Matching descriptions and rates are combined. Memos stay private unless copied.
            </small>
            <div class="invoice-work-title row">
              <h2>Billable work</h2>
              <div class="row">
                <button
                  aria-label="Copy selected memos to public lines"
                  disabled={!count}
                  onClick$={() => {
                    if (
                      !confirm(
                        "Copy the selected private memos into the public descriptions? Review them before you issue."
                      )
                    )
                      return;
                    const overrides = { ...edit.overrides };
                    for (const { entry } of selected) if (!overrides[entry.id]) overrides[entry.id] = entry.memo;
                    patch({ overrides });
                  }}
                >
                  <Icon icon={Copy} size={13} />
                  Copy memos to public lines
                </button>
                <button
                  disabled={!visible.length}
                  onClick$={() => patch({ selected: count === visible.length ? [] : visible.map((r) => r.entry.id) })}
                >
                  {count === visible.length ? "Clear selection" : "Select all"}
                </button>
              </div>
            </div>
            {!visible.length && <EmptyState title="No available sessions in this period" />}
            {visible.map(({ entry: e, price, name, day }) => {
              const checked = checkedIds.has(e.id);
              const seconds = e.end! - e.start;
              return (
                <div class="invoice-line" key={e.id}>
                  <label>
                    <input
                      aria-label={`Include ${day} ${name}`}
                      type="checkbox"
                      checked={checked}
                      onChange$={(_, el) =>
                        patch({
                          selected: el.checked ? [...edit.selected, e.id] : edit.selected.filter((id) => id !== e.id)
                        })
                      }
                    />
                  </label>
                  <div>
                    <input
                      aria-label={`Invoice description for ${name} on ${day}`}
                      disabled={!checked}
                      maxLength={300}
                      placeholder={edit.description || "Public line description"}
                      value={edit.overrides[e.id] ?? ""}
                      onInput$={(_, el) => patch({ overrides: { ...edit.overrides, [e.id]: el.value } })}
                    />
                    <small>
                      {name} · {weekFormat.format(new Date(day))} · {duration(seconds)} ·{" "}
                      {money(price, customer.currency)}/h
                    </small>
                    <small class="invoice-memo">
                      <Icon icon={Lock} size={12} />
                      Private · {e.memo || "Untitled"}
                    </small>
                  </div>
                  <span>{money(lineAmount(seconds, price), customer.currency)}</span>
                </div>
              );
            })}
          </section>
        )}
        {step.value === "payment" && (
          <section class="invoice-form" key="payment">
            <div class="invoice-fields">
              <label>
                Issue date
                <input readOnly value={weekFormat.format(new Date(today))} />
              </label>
              <label>
                Due date
                <input
                  type="date"
                  required
                  min={today}
                  value={edit.due}
                  onChange$={(_, el) => patch({ due: el.value })}
                />
              </label>
              <label>
                Currency
                <input readOnly value={customer.currency} />
              </label>
            </div>
            <small>
              Issue date is set on confirmation in {zone}.
              {customer.terms !== undefined &&
                (customer.terms === 0
                  ? " The default due date is the day the draft is started."
                  : ` The default due date is ${customer.terms} days from draft creation.`)}
              {!!customer.methods?.length && ` Preferred methods: ${customer.methods.join(", ")}.`}
            </small>
            <div class="invoice-parties">
              <label>
                Bill from · {w.issuer.name}
                <textarea
                  rows={3}
                  maxLength={500}
                  value={edit.issuerDetails}
                  onInput$={(_, el) => patch({ issuerDetails: el.value })}
                  placeholder="Address, tax ID and contact details"
                />
              </label>
              <label>
                Bill to · {customer.name}
                <textarea
                  rows={3}
                  required
                  maxLength={500}
                  value={edit.address}
                  onInput$={(_, el) => patch({ address: el.value })}
                  placeholder="Client billing address and contact"
                />
              </label>
            </div>
            <label>
              Payment instructions
              <textarea
                rows={3}
                required
                maxLength={700}
                value={edit.instructions}
                onInput$={(_, el) => patch({ instructions: el.value })}
                placeholder="Manual instructions for this client"
              />
            </label>
            <label>
              Note to client
              <textarea
                rows={3}
                maxLength={700}
                value={edit.note}
                onInput$={(_, el) => patch({ note: el.value })}
                placeholder="Optional"
              />
            </label>
            <small>
              These details appear on the invoice and in any active portal for this client. Never include passwords or
              private portal credentials.
            </small>
          </section>
        )}
        {step.value === "preview" && (
          <>
            <p class="invoice-preview-note">
              <Icon icon={Lock} size={13} />
              Private draft · A4 preview
            </p>
            <InvoiceDocument invoice={preview} />
          </>
        )}
      </div>
    );
  }
);
