import { component$, Fragment, useSignal } from "@qwik.dev/core";
import type { PortalData, PublishedInvoice } from "../../../packages/billing/portal.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { InvoiceDocument, instructionText } from "../../../packages/ui/invoice-document.tsx";
import { PaymentButton } from "../../../packages/ui/payment-button.tsx";
import { ArrowLeft, Check, Icon, X } from "../../../packages/ui/icon.tsx";
import { ProjectChip, SegmentedTabs, StatusPill } from "../../../packages/ui/primitives.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { ProjectChart } from "./project-chart.tsx";
import { chartDate, periodUnit } from "./period-labels.ts";

const date = new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "short", day: "numeric" });
const shortDate = (day: string) => date.format(new Date(day));
const sections = ["Invoices", "Tasks", "Team"].map((label) => ({ label, value: label }));
const byIssue = (a: PublishedInvoice, b: PublishedInvoice) => b.issued.localeCompare(a.issued);

function portalButtons(invoice: PublishedInvoice) {
  // An amount-specific destination may be stale after even one receipt.
  // Preserve the issued paper, but retire the live payment actions.
  const links = invoice.paymentLinks?.filter(
    (link) => link.kind === "time" || link.kind === "invoices" || invoice.balance === invoice.total
  );
  if (!links?.length) return null;
  return (
    <div class="portal-payment-actions" role="group" aria-label={`Links for ${invoice.number}`}>
      {links.map((link, index) => (
        <PaymentButton key={index} link={link} pt={invoice.instructionLanguage === "pt"} />
      ))}
    </div>
  );
}

// A project or period can narrow the list, never the balance on an invoice.
export const PortalOverview = component$(({ data }: { data: PortalData }) => {
  const section = useSignal("Invoices");
  const project = useSignal("");
  const period = useSignal("");
  const detail = useSignal("");
  const history = useSignal(false);
  const { invoices, progress, currency } = data;
  const opened = invoices.find((i) => i.number === detail.value);
  const open = invoices.filter((i) => i.balance).sort(byIssue);
  const total = open.reduce((n, i) => n + i.balance, 0);
  const all = progress?.projects ?? [];
  const selected = all.find((p) => p.name === project.value);
  const projects = selected ? [{ ...selected, ...selected.detail }] : all;
  const periods = projects[0]?.periods ?? [];
  const cycle = projects[0]?.cycle ?? "weekly";
  const unit = periodUnit(cycle);
  const index = periods.findIndex((p) => p.from === period.value);
  const current = periods[index];
  const hours = periods.map((_, i) => projects.reduce((sum, p) => sum + p.hours[i], 0));
  const tasks = projects.flatMap((p) => p.tasks.map((t) => ({ ...t, project: p.name })));
  const visibleTasks = tasks.filter((task) => index < 0 || task.period === index);
  const references = new Set(tasks.map((t) => t.invoice));
  const scoped = invoices.filter((i) => !selected || references.has(i.number)).sort(byIssue);
  const matches = !current ? scoped : scoped.filter((i) => i.issued >= current.from && i.issued <= current.through);
  const prior = current && !matches.length ? scoped.find((i) => i.issued < current.from) : undefined;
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
          {portalButtons(opened)}
          {opened.balance > 0 && opened.instructions && (
            <p class="portal-instructions">{instructionText(opened.instructions)}</p>
          )}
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
              period.value = project.value = "";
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
              <h2>Hours per {unit}</h2>
              {all.length > 1 ? (
                <Select
                  label="Select project"
                  value={selected?.name ?? ""}
                  options={[{ id: "", label: "All projects" }, ...all.map((p) => ({ id: p.name, label: p.name }))]}
                  change$={(id) => {
                    project.value = id;
                    period.value = "";
                    history.value = false;
                  }}
                />
              ) : (
                all.length === 1 && <ProjectChip project={all[0]} />
              )}
            </div>
            <ProjectChart
              labels={periods.map((p) => chartDate(p.from, cycle))}
              values={hours}
              label="Billable hours"
              selected={index}
              select$={(i) => {
                period.value = index === i ? "" : periods[i].from;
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
                period.value = "";
                history.value = false;
              }}
            />
          ) : (
            <h2>Invoices</h2>
          )}
          {current && (
            <button aria-label={`Clear ${unit}`} onClick$={() => (period.value = "")}>
              {shortDate(current.from)} – {shortDate(current.through)} <Icon icon={X} size={12} />
            </button>
          )}
        </div>
        {section.value === "Invoices" ? (
          <Fragment key="invoices">
            {prior && <p>No issue this {unit}. Showing the most recent earlier invoice.</p>}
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
                {portalButtons(i)}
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
              <small>{index >= 0 ? `Billable hours this ${unit}` : `Billable hours over five ${unit}s`}</small>
            </div>
            <strong>{duration(index >= 0 ? hours[index] : hours.reduce((a, b) => a + b, 0))}</strong>
          </div>
        )}
      </section>
    </div>
  );
});
