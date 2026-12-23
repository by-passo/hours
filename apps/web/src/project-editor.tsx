import { component$, useConstant, useSignal } from "@qwik.dev/core";
import type { Client, Project } from "../../../packages/contracts/index.ts";
import { field, formHandler, type Send } from "../../../packages/ui/common.tsx";
import { formatAmount, parseAmount } from "../../../packages/ui/money.ts";
import { BillableSwitch, RateField, rateFrom } from "../../../packages/ui/rate-field.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { cycleLabels, nextReview, projectCycle, type Cycle } from "./project-work.ts";

const cycles = Object.entries(cycleLabels).map(([id, label]) => ({ id, label }));
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function updateInput(project: Project, cycle: Cycle, cycleAnchor?: string) {
  const { id, revision = 0, name, color, budget, cost, billableByDefault = !!project.rates.length } = project;
  return { id, revision, name, color, budget, cost, billableByDefault, cycle, cycleAnchor };
}

function Anchor({ value }: { value?: string }) {
  return (
    <label>
      First review date
      <input name="anchor" type="date" value={value} required />
    </label>
  );
}

type CycleProps = { project: Project; today: string; send: Send };
export const ProjectCycle = component$(({ project, today, send }: CycleProps) => {
  const choosing = useSignal(false);
  const saving = useSignal(false);
  const cycle = projectCycle(project);
  const review = nextReview(today, cycle, project.cycleAnchor);
  async function save(next: Cycle, anchor?: string) {
    saving.value = true;
    if (await send("update_project", updateInput(project, next, anchor))) choosing.value = false;
    saving.value = false;
  }
  return (
    <div class="project-schedule">
      <Select
        label="Billing cycle"
        showLabel
        options={cycles}
        value={choosing.value ? "fortnightly" : cycle}
        disabled={saving.value}
        change$={(next) => {
          if (next === "fortnightly") choosing.value = true;
          else if (next === cycle) choosing.value = false;
          else return save(next as Cycle);
        }}
      />
      {choosing.value ? (
        <form preventdefault:submit onSubmit$={formHandler((data) => save("fortnightly", field(data, "anchor")))}>
          <Anchor />
          <button class="primary" disabled={saving.value}>
            Save
          </button>
          <button type="button" disabled={saving.value} onClick$={() => (choosing.value = false)}>
            Cancel
          </button>
        </form>
      ) : (
        <span role="status">{review ? `Next review · ${date.format(new Date(review))}` : "No scheduled review"}</span>
      )}
    </div>
  );
});

type EditorProps = {
  project?: Project;
  clientId?: string;
  clients: Client[];
  send: Send;
  done$: () => void;
};

export const ProjectEditor = component$(({ project, clientId, clients, send, done$ }: EditorProps) => {
  // Capture the revision with the fields being edited. A background refresh
  // must not authorize saving an old form against a more recent revision.
  const original = useConstant(() => project);
  const selected = useSignal(original ? (original.client ?? "") : (clientId ?? clients.at(-1)?.id ?? ""));
  const billable = useSignal(original ? (original.billableByDefault ?? !!original.rates.length) : true);
  const schedule = useSignal<Cycle | undefined>(original && projectCycle(original));
  const saving = useSignal(false);
  const client = clients.find((c) => c.id === selected.value);
  const cycle = client ? (schedule.value ?? (billable.value ? "weekly" : "off")) : "off";
  const code = client?.currency;
  return (
    <form
      preventdefault:submit
      onSubmit$={formHandler(async (data) => {
        const cost = field(data, "cost");
        const fields = {
          name: field(data, "name"),
          color: field(data, "color"),
          budget: Math.round(Number(field(data, "budget")) * 3600) || null,
          cycle,
          cycleAnchor: cycle === "fortnightly" ? field(data, "anchor") : undefined,
          cost: code && cost ? parseAmount(cost, code) : undefined
        };
        saving.value = true;
        const saved = original
          ? await send("update_project", {
              id: original.id,
              revision: original.revision ?? 0,
              ...fields,
              billableByDefault: !!client && billable.value
            })
          : await send("create_project", {
              ...fields,
              client: client?.id ?? null,
              ...(client && billable.value ? { price: rateFrom(data), currency: code ?? field(data, "currency") } : {})
            });
        saving.value = false;
        if (saved) done$();
      })}
    >
      <div class="project-name">
        <label>
          Color
          <input name="color" type="color" value={original?.color ?? "#ffd2a7"} />
        </label>
        <label>
          Project name
          <input name="name" maxLength={300} required value={original?.name} />
        </label>
      </div>
      <Select
        label="Client"
        showLabel
        name="client"
        disabled={!!original}
        value={client?.id ?? ""}
        change$={(id) => {
          selected.value = id;
          schedule.value = undefined;
        }}
        options={[
          { id: "", label: "Personal · No client" },
          ...clients.map((c) => ({ id: c.id, label: c.currency ? `${c.name} · ${c.currency}` : c.name }))
        ]}
      />
      {client?.address && <small class="project-address">{client.address}</small>}
      {client && (!original || !!original.rates.length) && (
        <BillableSwitch checked={billable.value} change$={(value) => (billable.value = value)} />
      )}
      {client && !original && billable.value && <RateField key={client.id} currency={code} />}
      <div class="project-fields">
        {client && (
          <Select
            label="Billing cycle"
            showLabel
            value={cycle}
            options={cycles}
            change$={(next) => (schedule.value = next as Cycle)}
          />
        )}
        {cycle === "fortnightly" && <Anchor value={original?.cycleAnchor} />}
        <label>
          Budget in hours
          <input
            type="number"
            name="budget"
            min={1 / 3600}
            step="any"
            value={original?.budget ? original.budget / 3600 : undefined}
            placeholder="Optional"
          />
        </label>
        {code && (
          <label key={client.id}>
            Private cost per hour · {code}
            <input
              type="text"
              name="cost"
              inputMode="decimal"
              placeholder="Optional"
              value={original?.cost ? formatAmount(original.cost, code) : undefined}
              onInput$={(_, el) => {
                el.setCustomValidity(!el.value || parseAmount(el.value, code) ? "" : "Enter a positive hourly cost.");
              }}
              onChange$={(_, el) => {
                const amount = parseAmount(el.value, code);
                if (amount) el.value = formatAmount(amount, code);
              }}
            />
          </label>
        )}
      </div>
      {code && <small>Internal cost is an estimate using this rate for all project hours.</small>}
      <button class="primary" disabled={saving.value}>
        {original ? "Save changes" : "Create project"}
      </button>
    </form>
  );
});
