import { component$, useConstant, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import { currency, type Client, type Project, type Workspace } from "../../../packages/contracts/index.ts";
import { field, formHandler, type Send } from "../../../packages/ui/common.tsx";
import { Icon, Plus } from "../../../packages/ui/icon.tsx";
import { formatAmount, parseAmount } from "../../../packages/ui/money.ts";
import { SectionHeading } from "../../../packages/ui/primitives.tsx";
import { BillableSwitch, RateField, rateFrom } from "../../../packages/ui/rate-field.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { defaultCycle, projectCycle, type Cycle } from "../../../packages/billing/calendar.ts";
import { CycleFields } from "./billing-cycle.tsx";
import { ClientEditor } from "./clients.tsx";

type EditorProps = {
  project?: Project;
  clientId?: string;
  w: Workspace;
  country?: string;
  today: string;
  send: Send;
  cancel$: () => void;
  done$: () => void;
};

export const ProjectEditor = component$((props: EditorProps) => {
  const { project, clientId, w, country, today, send, cancel$, done$ } = props;
  const { clients } = w;
  // Capture the revision with the fields being edited. A background refresh
  // must not authorize saving an old form against a more recent revision.
  const original = useConstant(() => project);
  const selected = useSignal(original ? (original.client ?? "") : (clientId ?? clients.at(-1)?.id ?? ""));
  const client = clients.find((c) => c.id === selected.value);
  const billable = useSignal(original ? (original.billableByDefault ?? !!original.rates.length) : !!client?.currency);
  const schedule = useSignal<Cycle | undefined>(original && projectCycle(original));
  const saving = useSignal(false);
  const adding = useSignal<boolean>();
  const region = useSignal<HTMLDivElement>();
  useVisibleTask$(({ track }) => {
    const showClient = track(adding);
    if (showClient === undefined) return;
    region.value
      ?.querySelector<HTMLElement>(showClient ? ".client-editor [name=name]" : ".project-editor .select-trigger")
      ?.focus();
  });
  function chooseClient(next?: Client) {
    selected.value = next?.id ?? "";
    billable.value = !!next?.currency;
    schedule.value = undefined;
  }
  const cycle = client ? (schedule.value ?? defaultCycle(billable.value)) : "off";
  const code = client?.currency;
  const form = (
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
        disabled={!!original || saving.value}
        value={client?.id ?? ""}
        change$={(id) => chooseClient(clients.find((c) => c.id === id))}
        action$={original ? undefined : () => (adding.value = true)}
        options={[
          { id: "", label: "Personal · No client" },
          ...clients.map((c) => ({ id: c.id, label: c.currency ? `${c.name} · ${c.currency}` : c.name }))
        ]}
      >
        <Icon icon={Plus} /> Add client
      </Select>
      {client?.address && <small class="project-address">{client.address}</small>}
      {client && (!original || !!original.rates.length) && (
        <BillableSwitch checked={billable.value} change$={(value) => (billable.value = value)} />
      )}
      {client && !original && billable.value && <RateField key={client.id} currency={code} />}
      <div class="project-fields">
        {client && (
          <CycleFields
            key="billing-cycle"
            cycle={cycle}
            anchor={original?.cycleAnchor}
            today={today}
            change$={(next) => (schedule.value = next)}
          />
        )}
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
  return (
    <div ref={region}>
      {/* Keep the form mounted while adding a client so unsaved project fields survive both paths. */}
      <div hidden={adding.value}>
        <section class="card stack project-editor">
          <SectionHeading level={1} title={original ? "Edit project" : "New project"}>
            <button onClick$={cancel$}>Cancel</button>
          </SectionHeading>
          {form}
        </section>
      </div>
      {adding.value && (
        <div class="clients stack" key="add-client">
          <SectionHeading level={1} title="New project" />
          <ClientEditor
            country={country}
            defaultCurrency={w.profile?.currency ?? currency.options[0]}
            send={send}
            close$={(name) => {
              // Client names are unique. A workspace refresh can reorder the list.
              const created = name && props.w.clients.find((item) => item.name === name);
              if (created) chooseClient(created);
              adding.value = false;
            }}
          />
        </div>
      )}
    </div>
  );
});
