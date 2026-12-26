import { component$, useSignal } from "@qwik.dev/core";
import { currency, type Currency, type Project, type Workspace } from "../../../packages/contracts/index.ts";
import { field, formHandler } from "../../../packages/ui/common.tsx";
import { ArrowRight, Briefcase, FolderPlus, Icon, User } from "../../../packages/ui/icon.tsx";
import { BillableSwitch, RateField, rateFrom } from "../../../packages/ui/rate-field.tsx";
import { SearchPicker, type Choice } from "../../../packages/ui/search-picker.tsx";
import { defaultCycle, type Cycle } from "../../../packages/billing/calendar.ts";
import { CycleFields } from "./billing-cycle.tsx";

export type FirstProjectData = {
  project: string;
  projectId?: string;
  client?: string;
  clientId?: string;
  price?: number;
  currency?: Currency;
  cycle?: Cycle;
  cycleAnchor?: string;
};

type Props = { original?: Workspace; today: string; review$: (data: FirstProjectData) => void };

function SetupPicker({
  items,
  label,
  selected,
  change$
}: {
  items: Choice[];
  label: "Project" | "Client";
  selected: string;
  change$: (value: string) => void;
}) {
  const add = { id: "", label: `New ${label.toLowerCase()}` };
  return (
    <SearchPicker
      label={label}
      list={`${label}s`}
      selected={items.find((item) => item.id === selected) ?? add}
      placeholder={`Search ${label.toLowerCase()}s`}
      matches={(query) => {
        const term = query.toLowerCase().trim();
        return term
          ? items.filter((item) => `${item.label} ${item.hint ?? ""}`.toLowerCase().includes(term))
          : label === "Client"
            ? items
            : [add, ...items];
      }}
      change$={change$}
      addLabel="Add client"
      add$={label === "Client" ? () => change$("") : undefined}
    />
  );
}

export const FirstProject = component$(({ original, today, review$ }: Props) => {
  const projects = original?.projects ?? [];
  const selected = useSignal(projects.length === 1 ? projects[0].id : "");
  const project = projects.find((p) => p.id === selected.value);
  return (
    <div class="stack setup-project">
      <div>
        <h1 tabIndex={-1}>{original ? "Project details" : "Your first project"}</h1>
        <p>
          {original ? "Choose a project to edit, add a new one, or skip this step." : "What would you like to track?"}
        </p>
      </div>
      {original && projects.length > 0 && (
        <SetupPicker
          label="Project"
          selected={selected.value}
          change$={(id) => (selected.value = id)}
          items={projects.map((p) => ({
            id: p.id,
            label: p.name,
            hint: original.clients.find((c) => c.id === p.client)?.name ?? "Personal"
          }))}
        />
      )}
      <ProjectForm
        key={selected.value || "new"}
        original={original}
        today={today}
        project={project}
        review$={review$}
      />
    </div>
  );
});

const ProjectForm = component$(({ original, project: existing, today, review$ }: Props & { project?: Project }) => {
  const kind = useSignal<"client" | "personal" | undefined>(
    existing ? (existing.client ? "client" : "personal") : undefined
  );
  const billable = useSignal(existing ? (existing.billableByDefault ?? !!existing.rates.length) : true);
  const selectedClient = useSignal(existing?.client ?? "");
  const schedule = useSignal<Cycle>();
  const cycle = schedule.value ?? defaultCycle(billable.value);
  const clients = original?.clients ?? [];
  const customer = clients.find((c) => c.id === selectedClient.value);
  const client = kind.value === "client";

  // A stable form keeps the caret and unsaved values when revisiting this step.
  // Disabled groups never participate in validation or form submission.
  return (
    <form
      class="setup-project"
      preventdefault:submit
      onSubmit$={formHandler((form) => {
        const draft: FirstProjectData = { project: field(form, "project").trim(), projectId: existing?.id };
        if (!client) return review$(draft);
        draft.clientId = customer?.id;
        draft.client = !existing && customer ? customer.name : field(form, "client").trim();
        if (!existing) {
          draft.cycle = cycle;
          if (cycle === "fortnightly") draft.cycleAnchor = field(form, "anchor");
        }
        if (!billable.value) return review$(draft);
        const price = rateFrom(form);
        if (price) review$({ ...draft, price, currency: currency.parse(field(form, "currency")) });
      })}
    >
      <label class="project-question">
        Project name
        <span>
          <Icon icon={FolderPlus} size={22} />
          <input
            name="project"
            value={existing?.name}
            required
            pattern={".*\\S.*"}
            maxLength={300}
            placeholder="Website redesign, Studying…"
          />
        </span>
      </label>
      {!existing && (
        <fieldset class="project-kind">
          <legend>Is this for a client?</legend>
          <div>
            <label>
              <input
                type="radio"
                name="kind"
                required
                value="client"
                checked={client}
                onChange$={() => (kind.value = "client")}
              />
              <Icon icon={Briefcase} size={19} /> Yes, for a client
            </label>
            <label>
              <input
                type="radio"
                name="kind"
                required
                value="personal"
                checked={kind.value === "personal"}
                onChange$={() => (kind.value = "personal")}
              />
              <Icon icon={User} size={19} /> No, just for me
            </label>
          </div>
        </fieldset>
      )}
      <div class="setup-reveal" data-open={client} inert={!client}>
        <fieldset disabled={!client}>
          {!existing && clients.length > 0 && (
            <SetupPicker
              label="Client"
              selected={selectedClient.value}
              items={clients.map((c) => ({ id: c.id, label: c.name, hint: c.currency ?? "No billing currency" }))}
              change$={(id) => (selectedClient.value = id)}
            />
          )}
          {(existing || !customer) && (
            <div>
              <label>
                Client name
                <input
                  name="client"
                  value={customer?.name}
                  required
                  pattern={".*\\S.*"}
                  maxLength={300}
                  placeholder="Client or company"
                  aria-describedby={existing ? "setup-client-hint" : undefined}
                />
              </label>
              {existing && <small id="setup-client-hint">This name is shared across the client’s projects.</small>}
            </div>
          )}
          <div>
            <BillableSwitch checked={billable.value} change$={(value) => (billable.value = value)} />
            <small>
              {billable.value
                ? "You can still mark time on individual tasks as non-billable."
                : existing?.rates.length
                  ? "Your rates stay available for individual billable entries."
                  : "Add a rate later to make time on individual tasks billable."}
            </small>
          </div>
          <div class="setup-reveal" data-open={billable.value} inert={!billable.value}>
            <fieldset disabled={!billable.value}>
              <RateField
                key={selectedClient.value || "hourly"}
                currency={customer?.currency}
                defaultCurrency={original?.profile?.currency}
                price={existing?.rates[0]?.price}
              />
            </fieldset>
          </div>
          {!existing && (
            <CycleFields key="billing-cycle" cycle={cycle} today={today} change$={(next) => (schedule.value = next)} />
          )}
        </fieldset>
      </div>
      {kind.value === "personal" && <small>Personal projects track time without a client or invoices.</small>}
      <div class="setup-actions">
        <small>{original ? "Existing hours keep their rates." : "You can import from another platform later."}</small>
        <button class="primary">
          {original ? "Review changes" : "Review setup"} <Icon icon={ArrowRight} />
        </button>
      </div>
    </form>
  );
});
