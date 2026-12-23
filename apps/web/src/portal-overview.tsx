import { component$, Fragment, useSignal } from "@qwik.dev/core";
import { shift } from "../../../packages/billing/calendar.ts";
import type { PortalData, PublishedInvoice } from "../../../packages/billing/portal.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { InvoiceDocument } from "../../../packages/ui/invoice-document.tsx";
import { ArrowLeft, Check, Icon, X } from "../../../packages/ui/icon.tsx";
import { ProjectChip, SegmentedTabs, StatusPill } from "../../../packages/ui/primitives.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { WeeklyChart } from "./project-chart.tsx";

const date = new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "short", day: "numeric" });
const shortDate = (day: string) => date.format(new Date(day));
const sections = ["Invoices", "Tasks", "Team"].map((label) => ({ label, value: label }));
const byIssue = (a: PublishedInvoice, b: PublishedInvoice) => b.issued.localeCompare(a.issued);

// A project or week can narrow the list, never the balance on an invoice.
export const PortalOverview = component$(({ data }: { data: PortalData }) => {
  const section = useSignal("Invoices");
  const project = useSignal("");
  const week = useSignal("");
  const detail = useSignal("");
  const history = useSignal(false);
  const { invoices, progress, currency } = data;
  const opened = invoices.find((i) => i.number === detail.value);
  const open = invoices.filter((i) => i.balance).sort(byIssue);
  const total = open.reduce((n, i) => n + i.balance, 0);
  const all = progress?.projects ?? [];
  const selected = all.find((p) => p.name === project.value);
  const projects = selected ? [selected] : all;
  const weeks = progress?.weeks ?? [];
  const index = weeks.indexOf(week.value);
  const hours = weeks.map((_, i) => projects.reduce((sum, p) => sum + p.hours[i], 0));
  const tasks = projects.flatMap((p) => p.tasks.map((t) => ({ ...t, project: p.name })));
  const visibleTasks = tasks.filter((task) => index < 0 || task.week === index);
  const references = new Set(tasks.map((t) => t.invoice));
  const scoped = invoices.filter((i) => !selected || references.has(i.number)).sort(byIssue);
  const matches = index < 0 ? scoped : scoped.filter((i) => i.issued >= week.value && i.issued < shift(week.value, 7));
  const prior = index >= 0 && !matches.length ? scoped.find((i) => i.issued < week.value) : undefined;
  const list = prior ? [prior] : matches;
  const paid = list.filter((i) => !i.balance);
  const visible = [...list.filter((i) => i.balance), ...paid.slice(0, history.value ? paid.length : 2)];
  const show = (number: string) => {
    detail.value = number;
    window.scrollTo(0, 0);
  };
  if (opened) {
    return (
      <div class="stack portal-document">
        <button class="portal-back" onClick$={() => show("")}>
          <Icon icon={ArrowLeft} /> Client overview
        </button>
        <section class="card stack">
          <div class="row">
            <h2>{opened.number}</h2>
            <strong>
              {opened.balance ? `${money(opened.balance, opened.currency)} ${opened.currency} due` : "Paid in full"}
            </strong>
          </div>
          {opened.receipts.map((r, n) => (
            <div key={n} class="row">
              <span>Received {r.date}</span>
              <b>{money(r.amount, opened.currency)}</b>
            </div>
          ))}
          {opened.balance > 0 && <p class="portal-instructions">{opened.instructions}</p>}
        </section>
        <InvoiceDocument
          invoice={{
            ...opened,
            draft: false,
            issuer: opened.issuer ?? data.issuer,
            recipient: opened.recipient ?? data.name,
            address: opened.address ?? "",
            servicePeriod: opened.from && opened.through ? `${opened.from} – ${opened.through}` : undefined
          }}
        />
      </div>
    );
  }
  return (
    <div class="portal-overview">
      <section class="portal-hero row">
        <div>
          <span>{data.name} · Total due</span>
          <h1>{currency ? `${money(total, currency)} ${currency}` : "No balance due"}</h1>
          <span>
            {open.length
              ? `${open.length} open · All projects`
              : invoices.length
                ? "All invoices paid"
                : "No invoices issued yet"}
          </span>
        </div>
        {open.length === 1 ? (
          <button onClick$={() => show(open[0].number)}>Payment instructions</button>
        ) : open.length ? (
          <button
            onClick$={() => {
              week.value = project.value = "";
              section.value = "Invoices";
              document.querySelector(".portal-billing")?.scrollIntoView({ block: "start" });
            }}
          >
            View open invoices
          </button>
        ) : (
          <Icon icon={Check} size={27} />
        )}
      </section>
      {progress && (
        <div class="portal-progress">
          <section class="card">
            <div class="row">
              <h2>Hours per week</h2>
              {all.length > 1 ? (
                <Select
                  label="Select project"
                  value={selected?.name ?? ""}
                  options={[{ id: "", label: "All projects" }, ...all.map((p) => ({ id: p.name, label: p.name }))]}
                  change$={(id) => {
                    project.value = id;
                    week.value = "";
                    history.value = false;
                  }}
                />
              ) : (
                all.length === 1 && <ProjectChip project={all[0]} />
              )}
            </div>
            <WeeklyChart
              labels={weeks.map(shortDate)}
              values={hours}
              label="Billable hours"
              selected={index}
              select$={(i) => {
                week.value = index === i ? "" : weeks[i];
                history.value = false;
              }}
            />
          </section>
          <section class="card portal-estimates">
            <h2>Work in progress</h2>
            <small>Estimates only · Excluded from total due</small>
            {projects.map((p) => (
              <div key={p.name} class="portal-estimate">
                <div class="row">
                  <ProjectChip project={p} />
                  {p.estimate.running && <StatusPill label="Tracking" tone="success" />}
                </div>
                <div class="row">
                  <span>{duration(p.estimate.seconds)}</span>
                  {currency && <strong>{money(p.estimate.amount, currency)}</strong>}
                </div>
              </div>
            ))}
            {!projects.length && <p>No shared projects yet.</p>}
          </section>
        </div>
      )}
      <section class="card portal-billing">
        <div class="row">
          {progress ? (
            <SegmentedTabs
              label="Client overview"
              items={sections}
              variant="underline"
              value={section.value}
              onChange$={(value) => {
                section.value = value;
                week.value = "";
                history.value = false;
              }}
            />
          ) : (
            <h2>Invoices</h2>
          )}
          {index >= 0 && (
            <button aria-label="Clear week" onClick$={() => (week.value = "")}>
              {shortDate(week.value)} – {shortDate(shift(week.value, 6))} <Icon icon={X} size={12} />
            </button>
          )}
        </div>
        {section.value === "Invoices" ? (
          <Fragment key="invoices">
            {prior && <p>No issue this week. Showing the most recent earlier invoice.</p>}
            {visible.map((i) => (
              <div class="portal-row" key={i.number}>
                <div>
                  <button class="portal-number" onClick$={() => show(i.number)}>
                    {i.number}
                  </button>
                  <small>
                    {i.balance ? `Due ${i.due}` : "Paid in full"} ·{" "}
                    {duration(i.lines.reduce((sum, l) => sum + l.seconds, 0))} worked
                  </small>
                </div>
                {i.balance > 0 && i.balance < i.total && <StatusPill label="Partial" tone="info" />}
                <strong>{money(i.balance || i.total, i.currency)}</strong>
                <button class={i.balance ? "primary" : ""} onClick$={() => show(i.number)}>
                  {i.balance ? "How to pay" : "Details"}
                </button>
              </div>
            ))}
            {paid.length > 2 && (
              <button onClick$={() => (history.value = !history.value)}>
                {history.value ? "Show fewer" : "View payment history"}
              </button>
            )}
            {!list.length && <p>No issued invoices for this period.</p>}
          </Fragment>
        ) : section.value === "Tasks" ? (
          <Fragment key="tasks">
            {visibleTasks.map((t, i) => (
              <div class="portal-row" key={i}>
                <div>
                  <strong>{t.description}</strong>
                  <small>
                    {t.project} · {t.invoice}
                  </small>
                </div>
                <strong>{duration(t.seconds)}</strong>
                <button onClick$={() => show(t.invoice)}>View invoice</button>
              </div>
            ))}
            {!visibleTasks.length && <p>No reviewed descriptions for this period.</p>}
          </Fragment>
        ) : (
          <div class="portal-row">
            <div>
              <strong>{data.issuer || "Project team"}</strong>
              <small>{index >= 0 ? "Billable hours this week" : "Billable hours over five weeks"}</small>
            </div>
            <strong>{duration(index >= 0 ? hours[index] : hours.reduce((a, b) => a + b, 0))}</strong>
          </div>
        )}
      </section>
    </div>
  );
});
