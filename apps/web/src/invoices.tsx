import { component$, Fragment, useSignal } from "@qwik.dev/core";
import { hasCurrency, type Invoice } from "../../../packages/contracts/index.ts";
import { field, formHandler, money, now, target, type Send } from "../../../packages/ui/common.tsx";
import { DateInput } from "../../../packages/ui/date-input.tsx";
import { AmountInput } from "../../../packages/ui/rate-field.tsx";
import { parseAmount } from "../../../packages/ui/money.ts";
import { duration, localDay } from "../../../packages/tracking/index.ts";
import { InvoiceDashboard, invoiceStatus } from "./invoice-dashboard.tsx";
import { InvoiceEditor, sheet } from "./invoice-editor.tsx";
import type { InvoiceGuard, SaveDraft } from "./draft-autosave.ts";
import { allInvoices, availableWork, workByClient } from "./invoice-overview.ts";
import { HeldHours } from "./clockify-review.tsx";
import { BillingSetup, type Member } from "./settings.tsx";
import { ArrowLeft, CaretRight, Icon, Pencil, Trash } from "../../../packages/ui/icon.tsx";
import { InvoiceDocument, type InvoiceDocumentModel } from "../../../packages/ui/invoice-document.tsx";
import { draftAction, nextNumber } from "../../../packages/billing/index.ts";
import { reviewable } from "../../../packages/import/archive.ts";
import { EmptyState, SectionHeading } from "../../../packages/ui/primitives.tsx";
import type { PerspectiveProps } from "./perspective-header.tsx";
import { chooseClient } from "./perspective.ts";
import "./invoices.css";

function documentCard(i: Invoice, model: InvoiceDocumentModel, send: Send, today: string, paymentOpen = false) {
  return (
    <section key={i.id} class="card stack">
      <div class="row">
        <strong>
          {invoiceStatus(i, today)}　{i.number}
        </strong>
        <strong>
          {money(i.balance, i.currency)} {i.currency}
        </strong>
      </div>
      <small>
        {i.issued && `Issued ${i.issued} · `}Due {i.due}
      </small>
      <details>
        <summary>Invoice details</summary>
        <div class="stack">
          <p>
            {i.issuer} → {i.recipient} {i.address}
          </p>
          {i.from && i.through && (
            <p>
              Service period · {i.from} – {i.through}
            </p>
          )}
          {model.summary && <p>{model.summary}</p>}
          {model.lines.map((line, index) => (
            <div key={index} class="row">
              <span>{line.description}</span>
              {duration(line.seconds)} ·{" "}
              {(line.prices ?? [line.price]).map((price) => money(price, i.currency)).join(" / ")}/h
              <strong>{money(line.amount, i.currency)}</strong>
            </div>
          ))}
          <div class="row">
            Total<strong>{money(i.total, i.currency)}</strong>
          </div>
          {i.receipts.map((r, index) => (
            <div class="row" key={index}>
              Received {r.date}
              <strong>{money(r.amount, i.currency)}</strong>
            </div>
          ))}
          {i.note && <p class="invoice-note">{i.note}</p>}
          {i.balance > 0 && i.instructions && <p class="invoice-note">{i.instructions}</p>}
        </div>
      </details>
      {i.number && i.balance > 0 && (
        <details open={paymentOpen}>
          <summary>Record payment</summary>
          <form
            preventdefault:submit
            onSubmit$={formHandler(async (f, el) => {
              if (
                await send("record_payment", {
                  ...target(i),
                  amount: parseAmount(field(f, "amount"), i.currency),
                  currency: i.currency,
                  date: field(f, "date"),
                  method: field(f, "method"),
                  reference: field(f, "reference")
                })
              )
                el.reset();
            })}
          >
            <p>Only record funds already received. This does not move money.</p>
            <div class="row">
              <label>
                Amount ({i.currency})
                <AmountInput code={i.currency} name="amount" max={i.balance} />
              </label>
              <DateInput
                key="received"
                label="Received"
                name="date"
                required
                today={today}
                min={i.issued}
                max={today}
              />
            </div>
            <label>
              Method
              <input name="method" required />
            </label>
            <label>
              Reference
              <input name="reference" required />
            </label>
            <button class="primary">Record receipt</button>
          </form>
        </details>
      )}
    </section>
  );
}
type InvoiceProps = PerspectiveProps & {
  w: Member;
  send: Send;
  saveDraft$: SaveDraft;
  icon$: (host: string) => Promise<string | undefined>;
  guard: InvoiceGuard;
  openImport$: () => void;
  initialInvoiceId?: string;
  returnToProject$?: () => void;
};
type InvoiceScreen =
  | { view: "list" | "choose" }
  | { view: "detail"; id: string; payment?: boolean }
  | { view: "edit"; client: string; id?: string; payment?: boolean };

export const Invoices = component$((props: InvoiceProps) => {
  const screen = useSignal<InvoiceScreen>(() => {
    const id = props.initialInvoiceId;
    return id && props.w.invoices.some((i) => i.id === id) ? { view: "detail", id } : { view: "list" };
  });
  const region = useSignal<HTMLDivElement>();
  function navigate(next: InvoiceScreen) {
    // A row near the bottom of a narrow list can sit a whole screen below
    // the receipt form. Move to the invoice area, not the stacked sidebar.
    const root = region.value;
    if (root && root.getBoundingClientRect().top < 0) root.scrollIntoView();
    root?.focus({ preventScroll: true });
    screen.value = next;
  }
  return (
    <div class="invoice-region" tabIndex={-1} ref={region}>
      <InvoiceView key="view" {...props} route={screen.value} navigate$={navigate} />
    </div>
  );
});

type ViewProps = InvoiceProps & { route: InvoiceScreen; navigate$: (next: InvoiceScreen) => void };
const InvoiceView = component$((props: ViewProps) => {
  const { w, send, openImport$, route, navigate$, initialInvoiceId, returnToProject$ } = props;
  const perspective = props.perspective.value;
  const filters = useSignal(() => ({ ...allInvoices }));
  const busy = useSignal(false);
  const current = "id" in route && route.id ? w.invoices.find((i) => i.id === route.id) : undefined;
  const today = localDay(now(), w.issuer.zone);
  const fromProject = route.view === "detail" && route.id === initialInvoiceId && !!returnToProject$;
  function back() {
    if (fromProject) returnToProject$();
    else navigate$({ view: "list" });
  }
  const clients = w.clients.filter(hasCurrency);
  const destination = fromProject ? "project" : "invoices";
  const backButton = (
    <button class="invoice-back" aria-label={`Back to ${destination}`} onClick$={back} disabled={busy.value}>
      <Icon icon={ArrowLeft} />
      {fromProject ? "Project" : "Invoices"}
    </button>
  );
  if ("id" in route && route.id && (!current || (route.view === "edit" && current.number)))
    return (
      <div class="invoice-detail stack">
        <SectionHeading level={1} title="Invoices" />
        <EmptyState title="This draft is no longer available">
          <button onClick$={back}>Back to {destination}</button>
        </EmptyState>
      </div>
    );
  if (route.view === "detail" && current) {
    const model = sheet(w, current);
    const next = nextNumber(w, current.issueDate ?? today);
    const correction = draftAction(current, model.address, today);
    return (
      <div class="invoice-detail stack" key={`detail-${current.id}`}>
        {backButton}
        {!current.number ? (
          <Fragment key="draft-actions">
            <SectionHeading level={1} title="Review draft" subtitle={`${model.recipient} · ${current.currency}`}>
              <button
                disabled={busy.value}
                onClick$={() =>
                  navigate$({
                    view: "edit",
                    client: current.client,
                    id: current.id,
                    payment: !!correction && !!current.description
                  })
                }
              >
                <Icon icon={Pencil} size={14} />
                Edit draft
              </button>
              <button
                class="invoice-discard"
                disabled={busy.value}
                onClick$={async () => {
                  if (busy.value) return;
                  if (!confirm("Discard this private draft and release its time?")) return;
                  busy.value = true;
                  if (await send("discard_draft", target(current))) back();
                  busy.value = false;
                }}
              >
                <Icon icon={Trash} size={14} />
                Discard
              </button>
              <button
                class="primary"
                disabled={busy.value || !!correction}
                onClick$={async () => {
                  if (busy.value) return;
                  busy.value = true;
                  await send("issue_invoice", { ...target(current), expectedNumber: next.number });
                  busy.value = false;
                }}
              >
                Issue invoice
              </button>
            </SectionHeading>
            <div class="invoice-summary">
              <div>
                <small>Next number</small>
                <strong>{next.number}</strong>
              </div>
              <div>
                <small>Draft total</small>
                <strong>
                  {money(current.total, current.currency)} {current.currency}
                </strong>
              </div>
            </div>
            {correction && <p role="alert">{correction} under Edit draft before issuing.</p>}
            <p>
              Check the service dates, payment destination and total. Issuing assigns a permanent number and publishes
              this invoice to the client’s portal. You can’t edit it afterwards. No email will be sent.
            </p>
          </Fragment>
        ) : (
          <>
            <SectionHeading level={1} title="Invoice" subtitle={model.recipient} />
            {documentCard(current, model, send, today, route.payment)}
          </>
        )}
        <InvoiceDocument invoice={model} />
      </div>
    );
  }
  const work = workByClient(w);
  const eligible = clients.filter((c) => work.has(c.id));
  function start(client: string) {
    navigate$({ view: "edit", client });
  }
  if (route.view === "edit") {
    if (!w.issuer.name) return <BillingSetup key="issuer" w={w} send={send} onCancel$={back} />;
    return (
      <InvoiceEditor
        key={current?.id ?? route.client}
        w={w}
        client={route.client}
        clients={eligible}
        changeClient$={(client) => {
          props.changePerspective$(chooseClient(props.perspective.value, client));
          start(client);
        }}
        invoice={current}
        initialProjectId={perspective.project || undefined}
        payment={route.payment}
        send={send}
        saveDraft$={props.saveDraft$}
        icon$={props.icon$}
        guard={props.guard}
        close$={back}
        created$={(id) => {
          filters.value = { ...allInvoices };
          navigate$({ view: "detail", id });
        }}
      />
    );
  }
  if (route.view === "choose")
    return (
      <section class="invoice-detail stack">
        {backButton}
        <SectionHeading level={1} title="New invoice" subtitle="Choose the client to bill." />
        <div class="card stack list">
          {clients.map((c) => {
            const sessions = work.get(c.id) ?? [];
            return (
              <div class="row" key={c.id}>
                <div>
                  <strong>
                    {c.name} · {c.currency}
                  </strong>
                  <small>{duration(sessions.reduce((s, { entry }) => s + entry.end! - entry.start, 0))} unbilled</small>
                </div>
                {sessions.length ? (
                  <button
                    class="invoice-next"
                    onClick$={() => {
                      props.changePerspective$(chooseClient(props.perspective.value, c.id));
                      start(c.id);
                    }}
                  >
                    Review <Icon icon={CaretRight} size={14} />
                  </button>
                ) : (
                  <small>No entries</small>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  const client = perspective.client;
  return (
    <div class="stack" key="overview">
      <InvoiceDashboard
        key="dashboard"
        {...props}
        today={today}
        filters={filters}
        available={availableWork(w, perspective, work)}
        openImport$={openImport$}
        create$={() => {
          if (client && eligible.some((item) => item.id === client)) start(client);
          else if (eligible.length === 1) start(eligible[0].id);
          else navigate$({ view: "choose" });
        }}
        open$={(invoice, action) => {
          navigate$(
            action === "fix"
              ? { view: "edit", client: invoice.client, id: invoice.id, payment: !!invoice.description }
              : { view: "detail", id: invoice.id, payment: action === "payment" }
          );
        }}
      />
      {w.clockify && !perspective.client && !perspective.project && (
        <div class="clockify invoice-held" key="held">
          <HeldHours history={w.clockify} entries={w.entries} zone={w.issuer.zone} send={send} />
        </div>
      )}
      {w.clockify?.time.some((row) => !row.confirmed && reviewable(row)) &&
        (perspective.client || perspective.project) && (
          <p class="invoice-perspective-note">Held import hours are available under All clients and All projects.</p>
        )}
    </div>
  );
});
