import { component$, Fragment, useSignal } from "@qwik.dev/core";
import { lineAmount } from "../../../packages/billing/index.ts";
import { find, currency, type Client, type Project, type Workspace } from "../../../packages/contracts/index.ts";
import { localDay } from "../../../packages/tracking/index.ts";
import { field, formHandler, money, now, type Send } from "../../../packages/ui/common.tsx";
import { CaretLeft, CaretRight, Icon, Plus, X } from "../../../packages/ui/icon.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { CurrencyPicker, RateField, rateFrom } from "../../../packages/ui/rate-field.tsx";
import { EmptyState, ProjectChip, SectionHeading, SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { ProjectBreakdown, timeLabel, rangeLabel, type OpenInvoices, type ProjectTab } from "./project-breakdown.tsx";
import { ProjectChart } from "./project-chart.tsx";
import { ProjectEditor } from "./project-editor.tsx";
import { CycleChip } from "./billing-cycle.tsx";
import { chartDate, periodUnit } from "./period-labels.ts";
import { projectWork, type ProjectWork } from "./project-work.ts";
import { PerspectiveHeader, type PerspectiveProps } from "./perspective-header.tsx";
import { chooseProject, projectChoices } from "./perspective.ts";

type Props = PerspectiveProps & { send: Send };
type ProjectProps = Props & {
  initialProjectId?: string;
  initialTab?: ProjectTab;
  newForClientId?: string;
  initialNew?: boolean;
  invoices$?: OpenInvoices;
  cancel$?: () => void;
};

function rates(project: Project, client: Client, send: Send) {
  return (
    <div class="stack">
      {project.rates.map((rate) => (
        <div class="row" key={rate.id}>
          <span>{rate.name}</span>
          {client.currency && <strong>{money(rate.price, client.currency)}/h</strong>}
        </div>
      ))}
      <small>
        {project.rates.length
          ? "Choose a rate when tracking. Adding one keeps past sessions at their original prices."
          : "Add a rate to make individual entries billable. New timers will still start as non-billable."}
      </small>
      <form
        key="add-rate"
        class="project-add-rate"
        preventdefault:submit
        onSubmit$={formHandler(async (f, el) => {
          if (
            await send("add_rate", {
              project: project.id,
              name: field(f, "name"),
              price: rateFrom(f),
              currency: client.currency ?? field(f, "currency")
            })
          )
            el.reset();
        })}
      >
        <label>
          Rate name
          <input name="name" maxLength={300} required />
        </label>
        <RateField key="rate" currency={client.currency} />
        <button>Add rate</button>
      </form>
    </div>
  );
}

function totals(project: Project, work: ProjectWork, code?: string) {
  const { spent, billable, bills, unbilled } = work;
  const { budget, cost } = project;
  const used = budget ? (spent / budget) * 100 : 0;
  const drafts = bills.reduce(
    (sum, { invoice, amount }) => sum + (!invoice.number && invoice.currency === code ? amount : 0),
    0
  );
  const priced = code && !!project.rates.length;
  return (
    <div class="project-totals" role="group" aria-label="All-time project totals">
      <div>
        <span>Total time</span>
        <strong>{timeLabel(spent)}</strong>
        <small>{timeLabel(billable)} billable</small>
      </div>
      <div>
        <span>{budget && spent > budget ? "Over budget" : "Budget left"}</span>
        <strong>{budget ? timeLabel(Math.abs(budget - spent)) : "Not set"}</strong>
        <small>{budget ? `${timeLabel(budget)} · ${Math.round(used)}% used` : "No hour limit"}</small>
        {budget && (
          <span class="ui-budget-track" data-over={spent > budget} aria-hidden="true">
            <span style={{ width: `${Math.min(100, used)}%` }} />
          </span>
        )}
      </div>
      <div>
        <span>{code && cost ? "Est. internal cost" : "Internal cost"}</span>
        <strong>{code && cost ? money(lineAmount(spent, cost), code) : "—"}</strong>
        <small>{code && cost ? `${money(cost, code)}/h · Private` : "No cost rate"}</small>
      </div>
      <div>
        <span>Uninvoiced</span>
        <strong>{priced ? money(unbilled, code) : "—"}</strong>
        <small>{priced ? (drafts ? `${money(drafts, code)} in drafts` : "Available to bill") : "Non-billable"}</small>
      </div>
    </div>
  );
}

const ProjectDetails = component$(
  ({
    w,
    send,
    project,
    edit$,
    initialTab,
    invoices$
  }: {
    w: Workspace;
    send: Send;
    project: Project;
    edit$: () => void;
    initialTab?: ProjectTab;
    invoices$?: OpenInvoices;
  }) => {
    const client = project.client ? find(w.clients, project.client) : null;
    const code = client?.currency ?? undefined;
    const offset = useSignal(0);
    const selected = useSignal<number>();
    const tab = useSignal<ProjectTab>(initialTab ?? "tasks");
    const metric = useSignal("value");
    const breakdown = useSignal<HTMLElement>();
    const at = now();
    const today = localDay(at, w.issuer.zone);
    const work = projectWork(project, w.entries, at, offset.value, w.invoices, w.issuer.zone);
    const { periods, schedule, hasEarlier, spent } = work;
    const cycle = schedule?.cycle ?? "weekly";
    const period = periodUnit(cycle);
    const selectedIndex = periods.findIndex((p) => p.start === selected.value);
    const current = periods[selectedIndex];
    const bars = metric.value === "time";
    const unit = !bars && project.rates.length ? code : undefined;
    const values = periods.map((p) => (bars ? p.spent : unit ? p.cumulativeValue : p.cumulativeTime));
    const total = bars ? values.reduce((sum, n) => sum + n, 0) : values.at(-1)!;
    const label = bars
      ? `Tracked over five ${period}s`
      : unit
        ? `Cumulative billable value · ${unit}`
        : "Cumulative time tracked";
    const move = (delta: number) => {
      offset.value += delta * periods.length;
      selected.value = undefined;
    };
    return (
      <Fragment key="project-details">
        <section class="project-overview" aria-label="Project overview">
          {(spent > 0 || client) && (
            <div class="row project-toolbar">
              {spent > 0 && (
                <SegmentedTabs
                  label="Chart metric"
                  items={[
                    { value: "value", label: "Project progress" },
                    { value: "time", label: `Hours per ${period}` }
                  ]}
                  value={metric.value}
                  onChange$={(next) => (metric.value = next)}
                />
              )}
              {spent > 0 && (
                <div class="project-range">
                  {(hasEarlier || offset.value < 0) && (
                    <Tooltip tip={`Earlier ${period}s`} disabled={!hasEarlier} onClick$={() => move(-1)}>
                      <Icon icon={CaretLeft} />
                    </Tooltip>
                  )}
                  <span aria-live="polite">{rangeLabel(periods[0], today, periods.at(-1))}</span>
                  {(hasEarlier || offset.value < 0) && (
                    <Tooltip tip={`Later ${period}s`} disabled={!offset.value} onClick$={() => move(1)}>
                      <Icon icon={CaretRight} />
                    </Tooltip>
                  )}
                </div>
              )}
              {client && <CycleChip schedule={schedule} today={today} edit$={edit$} />}
            </div>
          )}
          {spent ? (
            <Fragment key="project-chart">
              <div class="project-headline">
                <strong>{unit ? money(total, unit) : timeLabel(total)}</strong>
                <span>{label}</span>
              </div>
              <ProjectChart
                label={bars ? `Hours per ${period}` : label}
                labels={periods.map((p) => chartDate(p.from, cycle))}
                values={values}
                currency={unit}
                bars={bars}
                selected={selectedIndex}
                select$={(index) => {
                  const start = periods[index].start;
                  selected.value = selected.value === start ? undefined : start;
                  if (selected.value !== undefined) breakdown.value?.scrollIntoView({ block: "nearest" });
                }}
              />
            </Fragment>
          ) : (
            <EmptyState
              title="No time tracked yet"
              description="Start a timer or add a manual entry for this project."
            />
          )}
          {totals(project, work, code)}
        </section>
        <section ref={breakdown}>
          <div class="row project-breakdown">
            <SegmentedTabs
              label="Breakdown"
              variant="underline"
              items={[
                { value: "tasks", label: "Tasks" },
                { value: "team", label: "Team" },
                { value: "invoices", label: "Invoices" }
              ]}
              value={tab.value}
              onChange$={(next) => (tab.value = next)}
            />
            {current && (
              <button
                class="project-clear"
                aria-label={`Clear selected ${period}`}
                onClick$={() => (selected.value = undefined)}
              >
                {rangeLabel(current, today)} <Icon icon={X} size={13} />
              </button>
            )}
          </div>
          <div
            class="project-scroll"
            key={`${tab.value}:${offset.value}:${current?.start}`}
            role="region"
            aria-label="Project breakdown"
            tabIndex={0}
          >
            <ProjectBreakdown
              project={project}
              currency={code}
              invoices={w.invoices}
              invoices$={invoices$}
              work={work}
              tab={tab.value}
              selected={current}
              zone={w.issuer.zone}
              today={today}
            />
          </div>
        </section>
        {client && (
          <details key="rates" class="project-rates">
            <summary>Hourly rates ({project.rates.length})</summary>
            {rates(project, client, send)}
          </details>
        )}
      </Fragment>
    );
  }
);

export const Projects = component$((props: ProjectProps) => {
  const { w, send, changePerspective$, initialProjectId, initialTab, newForClientId, initialNew, invoices$, cancel$ } =
    props;
  const perspective = props.perspective.value;
  const clientId = useSignal(newForClientId);
  const editor = useSignal<"client" | "project" | "edit" | undefined>(
    initialNew || newForClientId ? "project" : undefined
  );
  const project = w.projects.find((p) => p.id === perspective.project);
  if (editor.value) {
    const addingClient = editor.value === "client";
    const editing = editor.value === "edit";
    return (
      <section class="card stack project-editor">
        <SectionHeading level={1} title={addingClient ? "New client" : editing ? "Edit project" : "New project"}>
          {!addingClient && !editing && <button onClick$={() => (editor.value = "client")}>New client</button>}
          {(cancel$ || project || addingClient) && (
            <button onClick$={() => (cancel$ ? cancel$() : (editor.value = undefined))}>Cancel</button>
          )}
        </SectionHeading>
        {addingClient ? (
          <form
            preventdefault:submit
            onSubmit$={formHandler(async (f) => {
              if (
                await send("create_client", {
                  name: field(f, "name"),
                  currency: field(f, "currency"),
                  address: field(f, "address")
                })
              ) {
                clientId.value = undefined;
                editor.value = "project";
              }
            })}
          >
            <label>
              Client name
              <input name="name" maxLength={300} required />
            </label>
            <label>
              Billing address
              <textarea name="address" rows={3} maxLength={500} placeholder="Required when invoicing" />
            </label>
            <CurrencyPicker value={w.profile?.currency ?? currency.options[0]} />
            <button class="primary">Create client</button>
          </form>
        ) : (
          <ProjectEditor
            key={editing ? project?.id : "create"}
            project={editing ? project : undefined}
            today={localDay(now(), w.issuer.zone)}
            clients={w.clients}
            clientId={clientId.value}
            send={send}
            done$={() => (editor.value = undefined)}
          />
        )}
      </section>
    );
  }
  const choices = projectChoices(w, perspective.client);
  const projects = w.projects.filter((item) => choices.some((choice) => choice.id === item.id));
  const editProject = () => (editor.value = "edit");
  return (
    <div class="projects">
      <PerspectiveHeader
        key="perspective-header"
        {...props}
        title="Projects"
        description="Follow project progress, budgets and billing."
      >
        {project && <button onClick$={editProject}>Edit project</button>}
        <button class="primary" onClick$={props.addProject$}>
          <Icon icon={Plus} /> New project
        </button>
      </PerspectiveHeader>
      {project ? (
        <div key={project.id}>
          <h2 class="project-detail-name">{project.name}</h2>
          <ProjectDetails
            key={project.id}
            w={w}
            send={send}
            project={project}
            edit$={editProject}
            initialTab={project.id === initialProjectId ? initialTab : undefined}
            invoices$={invoices$}
          />
        </div>
      ) : projects.length ? (
        <section class="project-list" aria-label="Projects">
          {projects.map((item) => (
            <button
              class="project-list-item"
              key={item.id}
              onClick$={() => changePerspective$(chooseProject(w, perspective, item.id))}
            >
              <ProjectChip project={item} />
              <span>{item.client ? find(w.clients, item.client).name : "Personal"}</span>
              <Icon icon={CaretRight} size={16} />
            </button>
          ))}
        </section>
      ) : (
        <EmptyState title="No projects in this perspective" description="Choose another client or add a project." />
      )}
    </div>
  );
});
