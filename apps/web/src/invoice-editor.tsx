import { component$, noSerialize, useConstant, useSignal, useTask$, useVisibleTask$ } from "@qwik.dev/core";
import {
  find,
  hasCurrency,
  schemas,
  type BillingClient,
  type DescriptionPart,
  type Invoice,
  type InvoiceDraft,
  type Project,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { draftTotals, nextNumber } from "../../../packages/billing/index.ts";
import { descriptionText } from "../../../packages/billing/description.ts";
import { hasPaymentInstructions, containsPortalLink } from "../../../packages/billing/instructions.ts";
import { commonSchedule, shift, type Period } from "../../../packages/billing/calendar.ts";
import { duration, localDay } from "../../../packages/tracking/index.ts";
import { money, now, target, type Send } from "../../../packages/ui/common.tsx";
import { DateInput } from "../../../packages/ui/date-input.tsx";
import { ArrowLeft, Eye, Icon, Pencil } from "../../../packages/ui/icon.tsx";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import {
  InvoiceDocument,
  defaultOrder,
  type DocumentEditor,
  type InvoiceDocumentModel
} from "../../../packages/ui/invoice-document.tsx";
import { available, defaultDescription, previousDescriptions, startingRange, type WorkRow } from "./invoice-work.ts";
import { InvoicePeriods } from "./invoice-periods.tsx";
import { documentLines } from "../../../packages/billing/presentation.ts";
import { InvoiceDisplayControls, displaySelection, initialDisplay, type Details } from "./invoice-display.tsx";
import { InvoiceDates } from "./invoice-dates.tsx";
import { InvoiceAddress } from "./invoice-address.tsx";
import { moveBlock, previewDrops } from "./invoice-layout.ts";
import { InvoiceDescription } from "./invoice-description.tsx";
import { PerspectiveControls, WorkspaceHeader } from "./perspective-header.tsx";
import { InvoiceDivider } from "./invoice-divider.tsx";
import type { Member } from "./settings.tsx";
import { PaymentInstructions } from "./payment-instructions.tsx";
import { paymentDefaults } from "./payment-copy.ts";
import { draftAutosave, type DraftStatus, type InvoiceGuard, type SaveDraft } from "./draft-autosave.ts";
import "./invoice-work.css";

export function sheet(w: Workspace, invoice: Invoice): InvoiceDocumentModel {
  const client = find(w.clients, invoice.client);
  return {
    draft: !invoice.number,
    issuer: invoice.issuer ?? w.issuer.name,
    recipient: invoice.recipient ?? client.name,
    address: invoice.address ?? client.address,
    issuerDetails: invoice.issuerDetails,
    due: invoice.due,
    issued: invoice.issued ?? invoice.issueDate,
    number: invoice.number,
    servicePeriod: invoice.from && invoice.through ? `${invoice.from} – ${invoice.through}` : undefined,
    instructions: invoice.instructions,
    instructionLanguage: invoice.instructionLanguage,
    note: invoice.note,
    total: invoice.total,
    currency: invoice.currency,
    paymentLinks: invoice.paymentLinks,
    instructionIndex: invoice.instructionIndex,
    order: invoice.order,
    summary: invoice.display && invoice.display.mode !== "single" ? invoice.description : undefined,
    lines: documentLines(invoice)
  };
}

function inRange(rows: WorkRow[], { from, through }: Period) {
  if (!from || !through) return [];
  return rows.filter((row) => row.day >= from && row.day <= through);
}

function scope(rows: WorkRow[], projects: Project[], project: string) {
  const scoped = project ? projects.filter((p) => p.id === project) : projects;
  return {
    rows: project ? rows.filter((r) => r.entry.project === project) : rows,
    schedule: commonSchedule(scoped)
  };
}

function loadDraft(
  w: Workspace,
  client: string,
  rows: WorkRow[],
  projects: Project[],
  invoice?: Invoice,
  initialProjectId?: string
) {
  const today = localDay(now(), w.issuer.zone);
  const reserved = invoice ? rows.filter((r) => r.entry.invoice === invoice.id) : [];
  const owners = new Set(reserved.map((r) => r.entry.project));
  const project = invoice
    ? owners.size === 1
      ? reserved[0].entry.project
      : ""
    : (projects.find((p) => p.id === initialProjectId)?.id ?? (projects.length === 1 ? projects[0].id : ""));
  const scoped = scope(rows, projects, project);
  const range = invoice
    ? { from: invoice.from ?? reserved[0]?.day ?? today, through: invoice.through ?? reserved.at(-1)?.endDay ?? today }
    : startingRange(scoped.rows, today, scoped.schedule);
  const selected = invoice ? reserved : inRange(scoped.rows, range);
  const details = new Map<string, Details>(
    invoice?.display?.rows.map(({ id, description, tags }) => [id, { description, tags }])
  );
  const customer = find(w.clients.filter(hasCurrency), client);
  // Undefined follows the project selection until the owner edits the text.
  // Even an empty saved description or a deliberate deletion takes priority.
  const parts: DescriptionPart[] | undefined = invoice
    ? (invoice.descriptionParts ?? [invoice.description])
    : undefined;
  const legacy = new Map<string, string>();
  for (const line of invoice?.lines ?? []) {
    if (line.description && line.description !== invoice?.description)
      for (const id of line.entryIds ?? []) legacy.set(id, line.description);
  }
  return {
    ...range,
    project,
    display: invoice?.display ?? initialDisplay,
    details,
    issueDate: invoice?.issueDate ?? today,
    paymentLinks: invoice?.paymentLinks ?? [],
    instructionIndex: invoice?.instructionIndex ?? 0,
    order: invoice?.order ?? defaultOrder,
    due: invoice?.due ?? shift(today, customer.terms ?? 10),
    parts,
    previous: invoice ? undefined : previousDescriptions(w, client),
    address: invoice?.address || customer.address,
    issuerDetails: invoice?.issuerDetails || w.billingProfile?.address || "",
    note: invoice?.note ?? "",
    instructions: invoice?.instructions ?? "",
    instructionLanguage: invoice ? (invoice.instructionLanguage ?? "en") : paymentDefaults(customer).language,
    reviewedTotal: invoice?.checkLinks ? undefined : invoice?.total,
    selected: new Set(selected.map((r) => r.entry.id)),
    legacy
  };
}

function prepareDraft(
  edit: ReturnType<typeof loadDraft>,
  snapshot: Workspace,
  rows: WorkRow[],
  projects: Project[],
  customer: BillingClient,
  draft: InvoiceDraft["draft"],
  today: string
) {
  const scoped = scope(rows, projects, edit.project);
  const visible = inRange(scoped.rows, edit);
  const selected = visible.filter((r) => edit.selected.has(r.entry.id));
  const totalSeconds = selected.reduce((sum, { entry }) => sum + entry.end! - entry.start, 0);
  const first = selected[0]?.entry.project;
  const descriptionProject = edit.project || (first && selected.every((r) => r.entry.project === first) ? first : "");
  const previous = edit.previous?.get(descriptionProject);
  const parts = edit.parts ?? previous ?? defaultDescription;
  const description = descriptionText(parts, {
    project:
      [...new Set(selected.map((r) => r.name))].join(", ") ||
      projects.find((p) => p.id === edit.project)?.name ||
      "Services",
    from: edit.from,
    through: edit.through,
    seconds: totalSeconds,
    client: customer.name
  });
  const input: InvoiceDraft = {
    client: customer.id,
    draft,
    from: edit.from,
    through: edit.through,
    due: edit.due,
    issueDate: edit.issueDate,
    display: displaySelection(edit.display, selected, snapshot.issuer.name, edit.details),
    order: edit.order,
    paymentLinks: edit.paymentLinks,
    instructionIndex: edit.instructionIndex,
    note: edit.note.trim(),
    issuerDetails: edit.issuerDetails.trim(),
    address: edit.address.trim(),
    instructions: edit.instructions.trim(),
    instructionLanguage: edit.instructionLanguage,
    description,
    descriptionParts: parts.some((part) => typeof part !== "string") ? parts : undefined,
    entries: selected.map(({ entry }) => ({ ...target(entry), description: edit.legacy.get(entry.id) }))
  };
  let amounts: ReturnType<typeof draftTotals> = { lines: [], total: 0 };
  let blocked = "";
  if (!edit.from || !edit.through || edit.from > edit.through || edit.through > today)
    blocked = "Check the service dates.";
  else if (!selected.length) blocked = "Select at least one session.";
  else {
    try {
      amounts = draftTotals(snapshot, input);
      if (!amounts.total) blocked = "Select work with a positive total.";
    } catch {
      blocked = "This work changed. Reopen the draft before saving.";
    }
  }
  const reviewLinks =
    (edit.paymentLinks.length > 0 || /https?:\/\//i.test(input.instructions)) && edit.reviewedTotal !== amounts.total;
  if (reviewLinks) input.checkLinks = true;
  if (containsPortalLink(input)) blocked = "Remove the private portal link before saving.";
  else if (description.length > 300) blocked = "Shorten the public description to 300 characters.";
  else if (!edit.due) blocked = "Choose a due date under Invoice dates.";
  else if (!blocked && !schemas.save_invoice_draft.safeParse(input).success)
    blocked = "Check all fields and select up to 500 sessions.";
  return {
    edit,
    input,
    amounts,
    blocked,
    reviewLinks,
    selected,
    visible,
    scoped,
    totalSeconds,
    parts,
    descriptionProject,
    reused: !!previous && !edit.parts
  };
}

const sections = [
  { value: "work", label: "Work" },
  { value: "payment", label: "Payment" }
] as const;
type Section = (typeof sections)[number]["value"];
type EditorProps = {
  w: Member;
  client: string;
  clients: BillingClient[];
  invoice?: Invoice;
  initialProjectId?: string;
  send: Send;
  saveDraft$: SaveDraft;
  icon$: (host: string) => Promise<string | undefined>;
  guard: InvoiceGuard;
  payment?: boolean;
  changeClient$: (id: string) => void;
  close$: () => void;
  created$: (id: string) => void;
};
export const InvoiceEditor = component$(
  ({
    w,
    client,
    clients,
    invoice,
    initialProjectId,
    send,
    saveDraft$,
    icon$,
    guard,
    payment,
    changeClient$,
    close$,
    created$
  }: EditorProps) => {
    // Hold the original revisions during review. A background refresh must not
    // silently substitute a different duration, rate or draft for the selection.
    const { snapshot, rows, draft, projects, zone, firstDay } = useConstant(() => {
      const rows = available(w, client, invoice);
      const projects = w.projects.filter((p) => p.client === client && p.rates.length);
      const starts = new Map<string, number>();
      const ids = new Set(projects.map((p) => p.id));
      for (const entry of w.entries) {
        if (!ids.has(entry.project)) continue;
        starts.set(entry.project, Math.min(starts.get(entry.project) ?? Infinity, entry.start));
      }
      return {
        snapshot: w,
        rows,
        draft: invoice ? target(invoice) : undefined,
        projects,
        firstDay: new Map(Array.from(starts, ([id, start]) => [id, localDay(start, w.issuer.zone)])),
        zone: w.issuer.zone
      };
    });
    const customer = find(snapshot.clients.filter(hasCurrency), client);
    const today = localDay(now(), zone);
    const prepare = (changes: ReturnType<typeof loadDraft>) =>
      prepareDraft(changes, snapshot, rows, projects, customer, draft, today);
    // Seed textareas once per editor. Echoing a delayed render into a field
    // can overwrite newer keystrokes and move the caret to the end.
    const initial = useConstant(() => loadDraft(snapshot, client, rows, projects, invoice, initialProjectId));
    const state = useSignal(() => prepare(initial));
    const form = useSignal<HTMLDivElement>();
    const dock = useSignal<HTMLDivElement>();
    const view = useSignal<"edit" | "raw">("edit");
    const address = useSignal<"issuer" | "client">();
    const previewTools: DocumentEditor = {
      address$: (party) => (address.value = party),
      note$: (note) => patch({ note }),
      focus$: (area) => {
        const root = form.value;
        if (typeof area === "number") {
          root?.querySelector<HTMLButtonElement>(`.payment-preview[data-payment-block="${area}"] button`)?.click();
          return;
        }
        const el = root?.querySelector<HTMLElement>(
          area === "description" ? ".description-editor" : ".payment-copy > textarea"
        );
        el?.focus();
        el?.scrollIntoView({ block: "center" });
      },
      move$: (from, to) => {
        const change = moveBlock(state.value.edit, from, to);
        if (change) patch(change);
      }
    };
    const paymentSection = useSignal<HTMLElement>();
    const active = useSignal<Section>(payment ? "payment" : "work");
    function scrollContainer() {
      // On narrow screens both panes share a scroll area, preview last.
      const inputs = form.value!;
      return getComputedStyle(inputs).overflowY === "auto" ? inputs : inputs.parentElement!;
    }
    function goTo(section: Section, animate = true) {
      const root = scrollContainer();
      const target = paymentSection.value;
      if (!target) return;
      const top =
        section === "work" ? 0 : root.scrollTop + target.getBoundingClientRect().top - root.getBoundingClientRect().top;
      const smooth = animate && !matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches;
      root.scrollTo({ top, behavior: smooth ? "smooth" : "instant" });
    }
    useVisibleTask$(
      ({ cleanup }) => {
        const panes = form.value!.parentElement!;
        cleanup(previewDrops(panes, previewTools.move$));
        const target = paymentSection.value!;
        const update = () => {
          const root = scrollContainer();
          const offset = target.getBoundingClientRect().top - root.getBoundingClientRect().top;
          const bottom = root.scrollHeight - root.clientHeight - root.scrollTop < 2;
          active.value = root.scrollTop > 0 && (offset < root.clientHeight / 3 || bottom) ? "payment" : "work";
        };
        panes.addEventListener("scroll", update, { passive: true, capture: true });
        // Reserve the actual dock height for scrolling and keyboard focus,
        // including larger touch controls and wrapped status text.
        const actions = dock.value!;
        const resize = new ResizeObserver(() => {
          actions.parentElement!.style.setProperty("--dock-height", `${actions.offsetHeight}px`);
          update();
        });
        resize.observe(actions);
        resize.observe(form.value!);
        resize.observe(target);
        if (payment) goTo("payment", false);
        cleanup(() => {
          panes.removeEventListener("scroll", update, true);
          resize.disconnect();
        });
      },
      { strategy: "document-ready" }
    );
    const failure = useSignal("");
    const busy = useSignal(false);
    const status = useSignal<DraftStatus>();
    const saver = useConstant(() =>
      noSerialize(
        draftAutosave(draft, draft ? [...state.value.edit.selected] : [], saveDraft$, (next) => {
          status.value = next;
        })
      )
    )!;
    const submission = useConstant(() => ({ key: "", operation: "" }));
    const {
      edit,
      input,
      amounts,
      blocked,
      reviewLinks,
      selected,
      visible,
      scoped,
      totalSeconds,
      parts,
      descriptionProject,
      reused
    } = state.value;
    const description = input.description;
    const changedZone = zone !== w.issuer.zone;
    const changedIdentity = w.issuer.name !== snapshot.issuer.name || find(w.clients, client).name !== customer.name;
    function patch(change: Partial<typeof edit>) {
      const next = prepare({ ...state.value.edit, ...change });
      state.value = next;
      saver.change(next.input, changedZone ? "The billing time zone changed. Reopen the invoice." : next.blocked);
      failure.value = "";
    }
    async function leave() {
      if (busy.value) return false;
      if (!saver.dirty()) return true;
      busy.value = true;
      const saved = await saver.flush();
      busy.value = false;
      return saved || confirm("Changes haven’t been saved. Leave without the latest changes?");
    }
    useTask$(({ cleanup }) => {
      guard.leave = leave;
      const warn = (event: BeforeUnloadEvent) => {
        if (saver.dirty() || busy.value) event.preventDefault();
      };
      const flush = () => {
        if (document.hidden && saver.dirty()) void saver.flush();
      };
      window.addEventListener("beforeunload", warn);
      document.addEventListener("visibilitychange", flush);
      cleanup(() => {
        if (guard.leave === leave) delete guard.leave;
        window.removeEventListener("beforeunload", warn);
        document.removeEventListener("visibilitychange", flush);
        saver.dispose();
      });
    });
    const first = (edit.project ? firstDay.get(edit.project) : [...firstDay.values()].sort()[0]) ?? today;
    const lastRange = useSignal<Period>({ from: edit.from, through: edit.through });
    function selectRange(range: Period, project = edit.project) {
      lastRange.value = range;
      const included = inRange(scope(rows, projects, project).rows, range);
      patch({ ...range, project, selected: new Set(included.map((r) => r.entry.id)) });
    }
    function changeDate(dates: Partial<Period>) {
      // Partial dates block saving, but must not reset explicit session exclusions.
      const range = { from: edit.from, through: edit.through, ...dates };
      if (!range.from || !range.through || range.from > range.through) return patch(range);
      const previous = lastRange.value;
      lastRange.value = range;
      const ids = new Set(edit.selected);
      for (const row of inRange(scoped.rows, range)) {
        if (row.day < previous.from || row.day > previous.through) ids.add(row.entry.id);
      }
      patch({ ...range, selected: ids });
    }
    const continues = visible.filter((r) => r.endDay > edit.through);
    const startedBefore = scoped.rows.filter((r) => r.day < edit.from && r.endDay >= edit.from);
    let problem = "";
    if (changedZone) problem = "The billing time zone changed. Reopen this editor to review service dates.";
    else if (changedIdentity) problem = "The issuer or client changed. Reopen the draft to review the details.";
    else if (blocked) problem = blocked;
    else if (!description) problem = "Add a public description under Work.";
    else if (edit.issueDate > today)
      problem = "This draft has a future issue date. Choose today or earlier to issue now.";
    else if (!input.address || !hasPaymentInstructions(input) || !input.due || input.due < edit.issueDate)
      problem = "Check the client address in the preview, payment instructions and due date.";
    else if (reviewLinks) problem = "The total changed. Check links under Payment before issuing.";
    const preview: InvoiceDocumentModel = {
      draft: true,
      issuer: snapshot.issuer.name,
      issuerDetails: input.issuerDetails,
      recipient: customer.name,
      address: input.address ?? "",
      issued: edit.issueDate,
      order: edit.order,
      paymentLinks: edit.paymentLinks,
      instructionIndex: edit.instructionIndex,
      summary: edit.display.mode === "single" ? undefined : input.description,
      due: input.due,
      currency: customer.currency,
      note: input.note,
      instructions: input.instructions,
      instructionLanguage: input.instructionLanguage,
      servicePeriod: `${edit.from} – ${edit.through}`,
      lines: documentLines({ ...input, lines: amounts.lines }),
      total: amounts.total
    };
    const count = selected.length;
    const original = selected.map((r) => r.original);
    const difference =
      amounts.lines.length && original.every((n) => n !== undefined)
        ? original.reduce((a, b) => a + b, 0) - amounts.total
        : 0;

    async function createInvoice() {
      if (busy.value) return;
      if (problem) {
        failure.value = problem;
        goTo(blocked || !description ? "work" : "payment");
        return;
      }
      const expectedNumber = nextNumber(w, edit.issueDate).number;
      if (
        !confirm(
          `Issue ${expectedNumber} to ${customer.name} for ${money(amounts.total, customer.currency)} ${customer.currency}?\n\nThis is permanent and visible in any active client portal. No email will be sent.`
        )
      )
        return;
      busy.value = true;
      try {
        if (!status.value) saver.change(input);
        if (!(await saver.flush())) return;
        const saved = saver.target();
        if (!saved) return;
        const key = `${saved.id}:${saved.revision}:${expectedNumber}`;
        if (submission.key !== key) {
          submission.key = key;
          submission.operation = crypto.randomUUID();
        }
        if (await send("issue_invoice", { ...saved, expectedNumber }, submission.operation)) created$(saved.id);
      } finally {
        busy.value = false;
      }
    }
    const failed = status.value?.state === "failed";
    const warning = failure.value || (failed || status.value?.state === "blocked" ? status.value?.message : "");
    // Autosave may have reserved this client's last session. Keep the current
    // client visible even if only other clients still have available work.
    const billingClients = draft ? [customer] : [customer, ...clients.filter((c) => c.id !== client)];
    return (
      <div class="invoice-editor" inert={busy.value}>
        <div class="invoice-head">
          <WorkspaceHeader key="invoice-header" title={draft ? "Edit draft" : "New invoice"} pinned>
            <PerspectiveControls
              key="invoice-context"
              q:slot="controls"
              current={{ client, project: edit.project }}
              clients={billingClients.map((c) => ({ id: c.id, label: `${c.name} · ${c.currency}` }))}
              projects={projects.map((p) => ({ id: p.id, label: p.name }))}
              client$={async (id) => {
                if (!draft && (await leave())) changeClient$(id);
              }}
              project$={(id) => {
                const next = scope(rows, projects, id);
                selectRange(startingRange(next.rows, today, next.schedule), id);
              }}
            />
          </WorkspaceHeader>
          {warning && (
            <div class="invoice-save-alert" role="alert">
              {warning}
              {failed && <button onClick$={() => saver.flush()}>Retry save</button>}
            </div>
          )}
        </div>
        <InvoiceDivider key="invoice-divider" account={w.accountId} />
        <div class="invoice-panes">
          <div
            id="invoice-form"
            class="invoice-inputs stack"
            ref={form}
            role="region"
            aria-label="Invoice form"
            tabIndex={0}
          >
            {difference !== 0 && (
              <p class="invoice-rounding" role="status">
                Individual entries total {money(amounts.total + difference, customer.currency)}. This invoice is{" "}
                {money(Math.abs(difference), customer.currency)} {difference > 0 ? "lower" : "higher"}. Check the rates
                and grouping: we round once per public line, not once per session.
              </p>
            )}
            <section class="invoice-form" key="work" aria-label="Work">
              <div class="row invoice-section-heading">
                <h2>Work</h2>
                <small aria-live="polite">
                  {count} selected · {duration(totalSeconds)}
                </small>
              </div>
              <div class="invoice-fields invoice-service-dates">
                <DateInput
                  key="from"
                  label="From"
                  value={edit.from}
                  today={today}
                  max={today}
                  change$={(from) => changeDate({ from })}
                />
                <DateInput
                  key="through"
                  label="Through"
                  value={edit.through}
                  today={today}
                  max={today}
                  change$={(through) => changeDate({ through })}
                />
              </div>
              {scoped.schedule ? (
                <InvoicePeriods
                  key={`${edit.project}:${today}`}
                  schedule={scoped.schedule}
                  rows={scoped.rows}
                  today={today}
                  first={first}
                  value={{ from: edit.from, through: edit.through }}
                  change$={selectRange}
                />
              ) : (
                <small>
                  {edit.project
                    ? "Manual billing. Choose any service dates."
                    : "These projects don’t share a billing cycle. Choose a project or enter dates manually."}
                </small>
              )}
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
                  {startedBefore.length === 1 ? "One session started" : `${startedBefore.length} sessions started`}{" "}
                  before this period and {startedBefore.length === 1 ? "belongs" : "belong"} to the period where{" "}
                  {startedBefore.length === 1 ? "it started" : "they started"}.
                </p>
              )}
              <InvoiceDisplayControls
                display={edit.display}
                change$={(display) => patch({ display })}
                details={edit.details}
                detail$={(id, change) => {
                  const details = new Map(state.value.edit.details);
                  details.set(id, { ...details.get(id), ...change });
                  patch({ details });
                }}
                rows={visible}
                selected={edit.selected}
                total={amounts.total}
                zone={zone}
                currency={customer.currency}
                select$={(selected) => patch({ selected })}
              />
              {edit.legacy.size > 0 && (
                <div class="row invoice-link-review">
                  <span>This draft has custom line descriptions. Check them in the preview.</span>
                  <button onClick$={() => patch({ legacy: new Map() })}>Use public description for all work</button>
                </div>
              )}
            </section>
            <section class="invoice-form" key="public" aria-label="Client-facing invoice details">
              <InvoiceDescription
                key={descriptionProject || "all"}
                parts={parts}
                text={description}
                reused={reused}
                change$={(parts) => patch({ parts })}
              />
              <section key="payment" ref={paymentSection} aria-label="Payment">
                {!!customer.methods?.length && <small>Preferred methods: {customer.methods.join(", ")}</small>}
                <PaymentInstructions
                  links={edit.paymentLinks}
                  icon$={icon$}
                  update$={(paymentLinks, removed) =>
                    patch({
                      paymentLinks,
                      instructionIndex:
                        removed !== undefined && removed < edit.instructionIndex
                          ? edit.instructionIndex - 1
                          : edit.instructionIndex,
                      reviewedTotal: reviewLinks ? edit.reviewedTotal : amounts.total
                    })
                  }
                  client={customer}
                  language={edit.instructionLanguage}
                  text={edit.instructions}
                  today={today}
                  change$={(instructions, instructionLanguage) =>
                    patch({
                      instructions,
                      instructionLanguage,
                      reviewedTotal: reviewLinks ? edit.reviewedTotal : amounts.total
                    })
                  }
                />
                {reviewLinks && (
                  <div class="row invoice-link-review">
                    <span>The total changed. Replace any links for the previous amount.</span>
                    <button onClick$={() => patch({ reviewedTotal: amounts.total })}>
                      I checked the links for {money(amounts.total, customer.currency)}
                    </button>
                  </div>
                )}
                <small>
                  These details appear on the invoice and in any active portal for this client. Never include passwords
                  or private portal credentials.
                </small>
              </section>
            </section>
            <section class="invoice-form" key="dates" aria-label="Invoice dates">
              <div class="row invoice-section-heading">
                <h2>Invoice dates</h2>
                <small>
                  {customer.currency} · {zone}
                </small>
              </div>
              <InvoiceDates
                today={today}
                issueDate={edit.issueDate}
                due={edit.due}
                terms={customer.terms ?? 10}
                change$={(dates) => patch(dates)}
              />
            </section>
          </div>
          <section class="invoice-live" aria-label="Live invoice preview" tabIndex={0}>
            <InvoiceDocument invoice={preview} edit={view.value === "edit" ? previewTools : undefined} />
            <div class="preview-dock">
              <SegmentedTabs
                label="Preview mode"
                value={view.value}
                items={[
                  { value: "edit", label: "Edit invoice preview", icon: Pencil },
                  { value: "raw", label: "View PDF output", icon: Eye }
                ]}
                onChange$={(value) => (view.value = value)}
              />
            </div>
          </section>
        </div>
        {address.value && (
          <InvoiceAddress
            w={w}
            send={send}
            client={address.value === "client" ? find(w.clients, client) : undefined}
            close$={(value) => {
              if (value) patch(address.value === "client" ? { address: value } : { issuerDetails: value });
              address.value = undefined;
            }}
          />
        )}
        <div class="invoice-dock" ref={dock}>
          <div class="invoice-actions" role="group" aria-label="Invoice actions">
            <Tooltip
              class="invoice-exit"
              tip="Back to invoices"
              onClick$={async () => {
                if (await leave()) close$();
              }}
            >
              <Icon icon={ArrowLeft} />
            </Tooltip>
            <small role="status">
              {warning ? "Private draft" : (status.value?.message ?? (draft ? "Private draft" : "Saves as you edit"))}
            </small>
            <SegmentedTabs
              label="Invoice sections"
              items={sections}
              value={active.value}
              onChange$={(section) => goTo(section)}
            />
            <button class="primary" disabled={busy.value} onClick$={createInvoice}>
              Create invoice
            </button>
          </div>
        </div>
      </div>
    );
  }
);
