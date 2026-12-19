import { component$, useSignal } from "@qwik.dev/core";
import { find, type Invoice, type Workspace } from "../../../packages/contracts/index.ts";
import {
  field,
  formHandler,
  logo,
  money,
  now,
  target,
  theme,
  type Send,
  type Theme
} from "../../../packages/ui/common.tsx";
import { duration, localDay } from "../../../packages/tracking/index.ts";

export function documentCard(i: Invoice, send?: Send) {
  const status = !i.number ? "Draft" : !i.balance ? "Paid" : i.balance < i.total ? "Partial" : "Open";
  return (
    <section key={i.id} class="card stack">
      <div class="row">
        <strong>
          {status}　{i.number}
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
          <h2>{i.description}</h2>
          {i.lines.map((l) => (
            <div key={l.price} class="row">
              {duration(l.seconds)} × {money(l.price, i.currency)}/h<strong>{money(l.amount, i.currency)}</strong>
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
          {i.balance > 0 && <p>{i.instructions}</p>}
        </div>
      </details>
      {send &&
        (!i.number ? (
          <div class="row">
            <button onClick$={() => send("discard_draft", target(i))}>Discard</button>
            <button class="primary" onClick$={() => send("issue_invoice", target(i))}>
              Issue invoice
            </button>
          </div>
        ) : (
          i.balance > 0 && (
            <details>
              <summary>Record payment</summary>
              <form
                preventdefault:submit
                onSubmit$={formHandler(async (f, el) => {
                  if (
                    await send("record_payment", {
                      ...target(i),
                      amount: Math.round(Number(field(f, "amount")) * 100),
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
                    <input type="number" min="0.01" step="0.01" max={i.balance / 100} name="amount" required />
                  </label>
                  <label>
                    Received
                    <input type="date" name="date" required />
                  </label>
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
          )
        ))}
    </section>
  );
}
export const Invoices = component$(({ w, send }: { w: Workspace; send: Send }) => {
  const selected = useSignal(w.clients[0]?.id);
  const client = selected.value;
  const eligible = w.entries.filter(
    (e) => e.end && e.billable && !e.invoice && find(w.projects, e.project).client === client
  );
  if (!client) return <p>Create a client first.</p>;
  return (
    <div class="stack">
      <label>
        Client
        <select value={client} onChange$={(_, el) => (selected.value = el.value)}>
          {w.clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {eligible.length ? (
        <form
          key={client}
          class="card"
          preventdefault:submit
          onSubmit$={formHandler(async (f, el) => {
            if (
              await send("save_invoice_draft", {
                client,
                entries: eligible.filter((e) => f.has(e.id)).map(target),
                description: field(f, "description"),
                instructions: field(f, "instructions"),
                due: field(f, "due")
              })
            )
              el.reset();
          })}
        >
          <h2>Prepare a draft</h2>
          {eligible.map((e) => (
            <label key={e.id} class="row">
              <input type="checkbox" name={e.id} checked />
              {localDay(e.start, w.issuer.zone)} · {e.memo} · {duration(e.end! - e.start)}
            </label>
          ))}
          <label>
            Public description
            <input name="description" required placeholder="Private memos stay internal" />
          </label>
          <label>
            Payment instructions
            <input name="instructions" required />
          </label>
          <label>
            Due date
            <input name="due" type="date" min={localDay(now(), w.issuer.zone)} required />
          </label>
          <button>Save draft</button>
        </form>
      ) : (
        <p>No unbilled sessions available.</p>
      )}
      {w.invoices.filter((i) => i.client === client).map((i) => documentCard(i, send))}
    </div>
  );
});
export type PortalData = { issuer: string; client: string; invoices: Invoice[] };
export const Portal = component$(({ data }: { data: PortalData }) => {
  const key = `appearance:${data.client}`;
  const mode = useSignal<Theme>((localStorage.getItem(key) as Theme) || "system");
  const { invoices } = data;
  return (
    <div class="portal">
      <main>
        <div class="row">
          {logo()}
          {theme(mode.value, (m) => {
            mode.value = m;
            localStorage.setItem(key, m);
          })}
        </div>
        <h1>{data.issuer}</h1>
        <div class="card">
          <p>Balance due</p>
          <div class="amount">
            {money(
              invoices.reduce((n, i) => n + i.balance, 0),
              invoices[0]?.currency ?? "USD"
            )}{" "}
            {invoices[0]?.currency}
          </div>
        </div>
        <h2>Invoices</h2>
        {!invoices.length && <p>No invoices issued yet.</p>}
        {invoices.map((i) => documentCard(i))}
      </main>
    </div>
  );
});
