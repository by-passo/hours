import { component$, useSignal } from "@qwik.dev/core";
import { duration, localDay } from "../../../packages/tracking/index.ts";
import {
  field,
  formHandler,
  ink,
  money,
  now,
  resume,
  target,
  workFrom,
  type Send
} from "../../../packages/ui/common.tsx";
import { find, type Entry, type Project, type Workspace } from "../../../packages/contracts/index.ts";
import { lineAmount } from "../../../packages/billing/index.ts";

type Props = { w: Workspace; send: Send };
const cents = (f: FormData, name: string) => Math.round(Number(field(f, name)) * 100);
const color = (p: Project) => ({ background: p.color, color: ink(p.color) });
const chip = (p: Project) => (
  <span class="chip" style={color(p)}>
    {p.name}
  </span>
);
export const Projects = component$(({ w, send }: Props) => (
  <div class="stack">
    <div class="grid">
      <form
        class="card"
        preventdefault:submit
        onSubmit$={formHandler(async (f, el) => {
          if (
            await send("create_client", {
              name: field(f, "name"),
              currency: field(f, "currency"),
              address: field(f, "address")
            })
          )
            el.reset();
        })}
      >
        <h2>New client</h2>
        <label>
          Client name
          <input name="name" required />
        </label>
        <label>
          Billing address
          <input name="address" required />
        </label>
        <label>
          Currency
          <select name="currency">
            {["USD", "BRL", "EUR", "GBP"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <button>Create client</button>
      </form>
      {w.clients.length > 0 && (
        <form
          class="card"
          preventdefault:submit
          onSubmit$={formHandler(async (f, el) => {
            if (
              await send("create_project", {
                client: field(f, "client"),
                name: field(f, "name"),
                price: cents(f, "price"),
                budget: Math.round(Number(field(f, "budget")) * 3600) || null,
                color: field(f, "color")
              })
            )
              el.reset();
          })}
        >
          <h2>New project</h2>
          <label>
            Client
            <select name="client">
              {w.clients.map((c) => (
                <option key={c.id} value={c.id}>{`${c.name} · ${c.currency}`}</option>
              ))}
            </select>
          </label>
          <div class="row">
            <label>
              Project name
              <input name="name" required />
            </label>
            <label>
              Color
              <input name="color" type="color" value="#ffd2a7" />
            </label>
          </div>
          <div class="row">
            <label>
              Hourly rate
              <input name="price" type="number" required min=".01" step=".01" />
            </label>
            <label>
              Budget in hours
              <input type="number" name="budget" min=".01" step=".01" placeholder="Optional" />
            </label>
          </div>
          <button class="primary">Create project</button>
        </form>
      )}
    </div>
    {w.clients.map((c) => (
      <section class="card stack" key={c.id}>
        <h2>{c.name}</h2>
        <p>
          {c.address} · {c.currency}
        </p>
        {w.projects
          .filter((p) => p.client === c.id)
          .map((p) => {
            const spent = w.entries
              .filter((e) => e.project === p.id)
              .reduce((a, e) => a + (e.end ?? now()) - e.start, 0);
            return (
              <div class="stack" key={p.id}>
                <div class="row">
                  {chip(p)}
                  <strong>{duration(spent)} spent</strong>
                </div>
                {p.budget ? (
                  <>
                    <progress max={p.budget} value={spent} />
                    <small>
                      {duration(Math.abs(p.budget - spent))} {spent > p.budget ? "over" : "remaining"}
                    </small>
                  </>
                ) : (
                  <small>No budget</small>
                )}
                {p.rates.map((r) => (
                  <div class="row" key={r.id}>
                    {r.name}
                    <strong>{money(r.price, c.currency)}/h</strong>
                  </div>
                ))}
                <form
                  class="row"
                  preventdefault:submit
                  onSubmit$={formHandler(async (f, el) => {
                    if (await send("add_rate", { project: p.id, name: field(f, "name"), price: cents(f, "price") }))
                      el.reset();
                  })}
                >
                  <label>
                    Rate name
                    <input name="name" required />
                  </label>
                  <label>
                    Hourly rate
                    <input type="number" name="price" min=".01" step=".01" required />
                  </label>
                  <button>Add rate</button>
                </form>
              </div>
            );
          })}
      </section>
    ))}
  </div>
));

const dayStart = (offset: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d.getTime() / 1000;
};
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localTime = (s: number) =>
  new Date(s * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const inputTime = (s: number) => localDay(s, zone) + "T" + localTime(s) + ":" + String(s % 60).padStart(2, "0");
export const Tracking = component$(({ w, send, reports }: { reports: boolean } & Props) => {
  const view = useSignal(reports ? "Week" : localStorage.getItem("view") || "Calendar");
  const offset = useSignal(0);
  const editing = useSignal("");
  const day = view.value === "Day";
  const first = offset.value - (day ? 0 : (new Date(dayStart(offset.value) * 1000).getDay() + 6) % 7);
  const start = dayStart(first),
    end = dayStart(first + (day ? 1 : 7));
  const entries = w.entries.filter((e) => e.start < end && (e.end ?? now()) > start);
  const length = (e: Entry, from = start, to = end) =>
    Math.max(0, Math.min(e.end ?? now(), to) - Math.max(e.start, from));
  const spent = (list: Entry[]) => list.reduce((s, e) => s + length(e), 0);
  const label = (s: number) => new Date(s * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
  const days = Array.from({ length: 7 }, (_, i) => dayStart(first + i));
  const selected = entries.find((e) => e.id === editing.value);
  return (
    <div class="stack">
      <div class="row">
        <div class="row">
          <button aria-label="Previous" onClick$={() => (offset.value -= day ? 1 : 7)}>
            ‹
          </button>
          <strong>
            {label(start)}
            {!day && ` – ${label(end - 1)}`}
          </strong>
          <button aria-label="Next" onClick$={() => (offset.value += day ? 1 : 7)}>
            ›
          </button>
          <button onClick$={() => (offset.value = 0)}>Today</button>
        </div>
        {!reports && (
          <div class="tabs">
            {["Day", "Week", "Calendar"].map((v) => (
              <button
                key={v}
                aria-pressed={v === view.value}
                onClick$={() => {
                  localStorage.setItem("view", v);
                  view.value = v;
                }}
              >
                {v}
              </button>
            ))}
          </div>
        )}
      </div>
      <div class="row">
        <strong>{duration(spent(entries))} tracked</strong>
        <small>Local time · {zone}</small>
      </div>
      {view.value === "Calendar" && (
        <div class="calendar card">
          <div class="days">
            {days.map((d, i) => {
              const next = dayStart(first + i + 1);
              return (
                <section class="day" key={d}>
                  <header class={d === dayStart(0) ? "today" : ""}>
                    {new Date(d * 1000).toLocaleDateString([], { weekday: "short" })}
                    <strong>{new Date(d * 1000).getDate()}</strong>
                    <small>{duration(entries.reduce((sum, e) => sum + length(e, d, next), 0))}</small>
                  </header>
                  <div class="slots">
                    {Array.from({ length: 24 }, (_, h) => (
                      <small key={h}>{h}:00</small>
                    ))}
                    {entries
                      .filter((e) => length(e, d, next) > 0)
                      .map((e) => {
                        const p = find(w.projects, e.project);
                        return (
                          <button
                            key={e.id}
                            class="block"
                            style={{
                              ...color(p),
                              top: `${((Math.max(d, e.start) - d) / (next - d)) * 100}%`,
                              height: `${Math.max(23, (length(e, d, next) / (next - d)) * 1344)}px`
                            }}
                            title={`${p.name} · ${e.memo} · ${duration(length(e, d, next))}`}
                            onClick$={() => {
                              editing.value = e.id;
                              document.querySelector("#entries")?.scrollIntoView();
                            }}
                          >
                            {p.name} · {e.memo}
                          </button>
                        );
                      })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
      {view.value === "Week" && (
        <section class="card stack">
          <div class="row">
            {days.map((d, i) => (
              <div key={d}>
                <small>{label(d)}</small>
                {duration(entries.reduce((n, e) => n + length(e, d, dayStart(first + i + 1)), 0))}
              </div>
            ))}
          </div>
          {w.projects.map((p) => {
            const work = entries.filter((e) => e.project === p.id);
            const estimate = p.rates.reduce(
              (s, r) =>
                s +
                lineAmount(spent(work.filter((e) => e.rate === r.id && e.end && !e.invoice && e.billable)), r.price),
              0
            );
            return (
              <div class="row" key={p.id}>
                {chip(p)}
                <strong>{duration(spent(work))}</strong>
                <span>{money(estimate, find(w.clients, p.client).currency)} unbilled</span>
              </div>
            );
          })}
        </section>
      )}
      <section id="entries" class="card stack list">
        <h2>Sessions</h2>
        {!entries.length && <p>No time recorded for this period.</p>}
        {entries.map((e) => (
          <div key={e.id} class="stack">
            <div class="row">
              <div>
                {chip(find(w.projects, e.project))} {e.memo || "Untitled"}
                <small>
                  {label(e.start)} · {localTime(e.start)} – {e.end ? localTime(e.end) : "Running"} ·{" "}
                  {e.billable ? "Billable" : "Non-billable"}
                </small>
              </div>
              <div class="row">
                <strong>{duration(length(e))}</strong>
                {e.end && (
                  <>
                    {!e.invoice && <button onClick$={() => (editing.value = selected === e ? "" : e.id)}>Edit</button>}
                    {resume(w.entries, e, send)}
                  </>
                )}
              </div>
            </div>
            {e === selected && e.end && !e.invoice && (
              <form
                preventdefault:submit
                onSubmit$={formHandler(async (f) => {
                  if (
                    await send("edit_entry", {
                      ...target(e),
                      ...workFrom(e),
                      memo: field(f, "memo"),
                      billable: f.has("billable"),
                      start: Date.parse(field(f, "start")) / 1000,
                      end: Date.parse(field(f, "end")) / 1000
                    })
                  )
                    editing.value = "";
                })}
              >
                <label>
                  Description
                  <input name="memo" value={e.memo} />
                </label>
                <div class="row">
                  <label>
                    Start
                    <input name="start" type="datetime-local" step="1" required value={inputTime(e.start)} />
                  </label>
                  <label>
                    End
                    <input name="end" type="datetime-local" step="1" required value={inputTime(e.end)} />
                  </label>
                </div>
                <label class="row">
                  <input name="billable" type="checkbox" checked={e.billable} />
                  Billable
                </label>
                <button>Save changes</button>
              </form>
            )}
          </div>
        ))}
      </section>
    </div>
  );
});
