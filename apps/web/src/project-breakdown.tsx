import { component$, Fragment, useSignal } from "@qwik.dev/core";
import { lineAmount } from "../../../packages/billing/index.ts";
import { find, type Entry, type Invoice, type Project } from "../../../packages/contracts/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { CaretDown, CaretRight, Icon } from "../../../packages/ui/icon.tsx";
import { EmptyState, StatusPill } from "../../../packages/ui/primitives.tsx";
import { invoiceStatus } from "./invoice-dashboard.tsx";
import { issuesInPeriod, projectGroups, type ProjectPeriod, type ProjectWork } from "./project-work.ts";
import { periodLabel } from "./period-labels.ts";

export type ProjectTab = "tasks" | "team" | "invoices";
export type OpenInvoices = (clientId: string, invoiceId?: string, projectId?: string) => void;

export const rangeLabel = (first: ProjectPeriod, today: string, last = first) =>
  periodLabel({ from: first.from, through: last.through > today ? today : last.through });

export function timeLabel(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (!hours && !minutes) return seconds ? `${seconds}s` : "0h";
  return [hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(" ");
}

function sessionStatus(entry: Entry, invoices: Invoice[]) {
  if (entry.end === null) return <StatusPill label="Running" tone="info" />;
  if (!entry.billable) return <StatusPill label="Non-billable" />;
  if (entry.invoice) return <StatusPill label={find(invoices, entry.invoice).number ?? "Draft"} />;
  return <StatusPill label="Unbilled" tone="info" />;
}

type GroupProps = {
  project: Project;
  currency?: string;
  date: Intl.DateTimeFormat;
  invoices: Invoice[];
  group: ReturnType<typeof projectGroups>[number];
};

const Group = component$(({ project, currency, invoices, group, date }: GroupProps) => {
  const open = useSignal(false);
  return (
    <Fragment key="group">
      <tr>
        <th scope="row">
          <button aria-expanded={open.value} onClick$={() => (open.value = !open.value)}>
            <Icon icon={open.value ? CaretDown : CaretRight} size={14} />
            {group.title || "Unassigned"}
          </button>
        </th>
        <td data-label="Sessions">{group.sessions.length}</td>
        <td data-label="Spent">{timeLabel(group.seconds)}</td>
        <td data-label="Billable">{currency && project.rates.length ? money(group.amount, currency) : "—"}</td>
        <td data-label="Est. cost">
          {currency && project.cost ? money(lineAmount(group.seconds, project.cost), currency) : "—"}
        </td>
      </tr>
      {open.value && (
        <tr class="project-sessions">
          <td colSpan={5}>
            {group.sessions.map(({ entry, start, seconds }) => (
              <div class="row project-session" key={entry.id}>
                <div>
                  <span>{entry.memo || "Untitled"}</span>
                  <small>
                    {date.format(start * 1000)}
                    {entry.rate && ` · ${find(project.rates, entry.rate).name}`}
                  </small>
                </div>
                <div class="row">
                  {sessionStatus(entry, invoices)}
                  <strong>{duration(seconds)}</strong>
                </div>
              </div>
            ))}
          </td>
        </tr>
      )}
    </Fragment>
  );
});

type BreakdownProps = Omit<GroupProps, "group" | "date"> & {
  tab: ProjectTab;
  work: ProjectWork;
  selected?: ProjectPeriod;
  zone: string;
  today: string;
  invoices$?: OpenInvoices;
};

function ProjectInvoices({ project, work, today, selected, invoices$ }: BreakdownProps) {
  const { bills, prior } = selected ? issuesInPeriod(work.bills, selected) : { bills: work.bills, prior: false };
  return (
    <Fragment key="invoice-list">
      {prior && <small role="status">No invoices issued this period. Showing the latest prior issue.</small>}
      {!bills.length ? (
        <EmptyState title={selected ? "No invoices issued by this period" : "No invoices yet"} />
      ) : (
        <table class="project-table">
          <thead>
            <tr>
              <th scope="col">Invoice</th>
              <th scope="col">Status</th>
              <th scope="col">Issued</th>
              <th scope="col">Time</th>
              <th scope="col">Project amount</th>
            </tr>
          </thead>
          <tbody>
            {bills.map(({ invoice, seconds, amount }) => {
              const title = invoice.number ?? (invoice.description || "Untitled draft");
              return (
                <tr key={invoice.id}>
                  <th scope="row">
                    {invoices$ ? (
                      <button onClick$={() => invoices$(invoice.client, invoice.id, project.id)}>
                        {title} <Icon icon={CaretRight} size={14} />
                      </button>
                    ) : (
                      title
                    )}
                  </th>
                  <td data-label="Status">{invoiceStatus(invoice, today)}</td>
                  <td data-label="Issued">{invoice.issued ?? "Pending"}</td>
                  <td data-label="Time">{timeLabel(seconds)}</td>
                  <td data-label="Project amount">{money(amount, invoice.currency)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Fragment>
  );
}

export function ProjectBreakdown(props: BreakdownProps) {
  const { project, invoices, currency, work, tab, selected, today, zone } = props;
  if (tab === "invoices") return <ProjectInvoices {...props} />;
  const team = tab === "team";
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: zone });
  const periods = selected ? [selected] : work.periods.toReversed().filter((p) => p.rows.length);
  if (!periods[0]?.rows.length) return <EmptyState title="No sessions in this period" />;
  return (
    <table class="project-table">
      <thead>
        <tr>
          <th scope="col">{team ? "Team member" : "Task / description"}</th>
          <th scope="col">Sessions</th>
          <th scope="col">Spent</th>
          <th scope="col">Billable</th>
          <th scope="col">Est. cost</th>
        </tr>
      </thead>
      {periods.map((period) => (
        <tbody key={period.start}>
          <tr class="project-period">
            <th scope="rowgroup" colSpan={5}>
              {rangeLabel(period, today)} · {timeLabel(period.spent)}
            </th>
          </tr>
          {projectGroups(project, period.rows, team).map((group) => (
            <Group
              key={`${tab}:${group.title}`}
              date={date}
              project={project}
              currency={currency}
              invoices={invoices}
              group={group}
            />
          ))}
        </tbody>
      ))}
    </table>
  );
}
