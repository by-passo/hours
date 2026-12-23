import { component$, useSignal } from "@qwik.dev/core";
import { lineAmount } from "../../../packages/billing/index.ts";
import type { Entry, Workspace } from "../../../packages/contracts/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { field, formHandler, money, target, workFrom, type Send } from "../../../packages/ui/common.tsx";
import { CaretDown, CaretUp, CurrencyDollar, Icon, Play } from "../../../packages/ui/icon.tsx";
import { ProjectChip } from "../../../packages/ui/primitives.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { dayGroups, midnight, type Part } from "./work-week.tsx";

export const inputTime = (seconds: number) => {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
};

export function inputSeconds(value: string, original: number) {
  // datetime-local omits :00 and can't identify the second occurrence of a
  // repeated hour. Changing only the memo must not move an existing instant.
  const local = value.length === 16 ? `${value}:00` : value;
  return local === inputTime(original) ? original : Date.parse(local) / 1000;
}

export function range(part: Part) {
  const start = inputTime(part.start).slice(11, 16);
  const end =
    part.end === midnight(part.start, 1)
      ? "24:00"
      : part.entry.end === null
        ? "Running"
        : inputTime(part.end).slice(11, 16);
  return `${start} – ${end}`;
}

export function billableLabel({ entry, seconds, client, rate }: Part) {
  return entry.billable && client?.currency && rate
    ? `Billable · ${money(lineAmount(seconds, rate.price), client.currency)} ${client.currency}`
    : "Non-billable";
}

type EditProps = { part: Part; original: Entry; send: Send; close$: () => void };
const EntryEditor = component$(({ part, original, send, close$ }: EditProps) => {
  const rateId = useSignal(original.rate ?? part.project.rates[0]?.id);
  if (original.end === null) return <p class="work-editor">Stop the timer before editing this session.</p>;
  const changed = original.revision !== part.entry.revision;
  const currency = part.client?.currency;
  return (
    <form
      class="work-editor"
      preventdefault:submit
      onKeyDown$={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) close$();
      }}
      onSubmit$={formHandler(async (data) => {
        if (changed || original.end === null || part.entry.invoice) return;
        if (
          await send("edit_entry", {
            ...target(original),
            ...workFrom(original),
            memo: field(data, "memo"),
            rate: field(data, "rate") || original.rate || (data.has("billable") ? part.project.rates[0]?.id : null),
            billable: data.has("billable"),
            start: inputSeconds(field(data, "start"), original.start),
            end: inputSeconds(field(data, "end"), original.end)
          })
        )
          close$();
      })}
    >
      <small>
        {range(part)} · {billableLabel(part)}
      </small>
      <label>
        Description
        <input name="memo" maxLength={500} value={original.memo} />
      </label>
      <div class="work-fields">
        <label>
          Start
          <input name="start" type="datetime-local" step="1" required value={inputTime(original.start)} />
        </label>
        <label>
          End
          <input name="end" type="datetime-local" step="1" required value={inputTime(original.end)} />
        </label>
        {currency && part.project.rates.length > 1 && (
          <Select
            label="Rate"
            showLabel
            name="rate"
            value={rateId.value}
            change$={(id) => (rateId.value = id)}
            options={part.project.rates.map((rate) => ({
              id: rate.id,
              label: `${rate.name} · ${money(rate.price, currency)}/h`
            }))}
          />
        )}
      </div>
      {changed && <small role="status">This session changed. Cancel and reopen it to review the latest version.</small>}
      <div class="work-inline">
        {!!part.project.rates.length && (
          <label class="row">
            <input name="billable" type="checkbox" checked={original.billable} />
            Billable
          </label>
        )}
        <button class="primary" disabled={changed}>
          Save changes
        </button>
        <button type="button" onClick$={close$}>
          Cancel
        </button>
      </div>
    </form>
  );
});

type RowProps = { w: Workspace; send: Send; parts: Part[]; grouped?: boolean; detail?: boolean };

export const EntryList = component$(({ w, send, parts, grouped, detail }: RowProps) => {
  const expanded = useSignal("");
  // Keep the exact revision the form opened on, including across workspace polls.
  const editing = useSignal<Entry | null>(null);
  const active = w.entries.find((e) => e.end === null);
  const groups = grouped ? dayGroups(parts) : parts.map((part) => [part]);
  const toggle = (entry: Entry) => {
    editing.value = editing.value?.id === entry.id ? null : entry;
  };
  const editor = (part: Part) => {
    const original = editing.value;
    if (!original || original.id !== part.entry.id) return null;
    if (part.entry.invoice) return <p class="work-editor">Linked to an invoice. Resuming creates another interval.</p>;
    return (
      <EntryEditor
        key={original.id}
        part={part}
        original={original}
        send={send}
        close$={() => (editing.value = null)}
      />
    );
  };
  const billableButton = ({ entry, project }: Part, expand?: () => void) =>
    !project.rates.length ? null : (
      <Tooltip
        class="work-round"
        tip={
          expand
            ? expanded.value === entry.id
              ? "Collapse sessions"
              : "Expand to change each session"
            : `${entry.billable ? "Billable" : "Non-billable"} · Toggle`
        }
        aria-expanded={expand ? expanded.value === entry.id : undefined}
        aria-pressed={entry.billable}
        disabled={!expand && (entry.end === null || !!entry.invoice || editing.value?.id === entry.id)}
        onClick$={() =>
          expand
            ? expand()
            : send("edit_entry", {
                ...target(entry),
                ...workFrom(entry),
                rate: entry.rate ?? project.rates[0].id,
                start: entry.start,
                end: entry.end,
                billable: !entry.billable
              })
        }
      >
        <Icon icon={CurrencyDollar} />
      </Tooltip>
    );
  return (
    <div class="work-entries">
      {!groups.length && <p class="work-empty">No entries on this day.</p>}
      {groups.map((group) => {
        const part = group[0];
        const { entry, project, rate, client } = part;
        const multiple = group.length > 1;
        const open = multiple ? expanded.value === entry.id : editing.value?.id === entry.id;
        const title = entry.memo || "Untitled";
        const expand = () => {
          expanded.value = open ? "" : entry.id;
          editing.value = null;
        };
        return (
          <div key={multiple ? `group:${entry.id}` : entry.id} class="work-group">
            <div class="work-row">
              <div class="work-rowtext">
                <button
                  class="work-description"
                  aria-expanded={open}
                  aria-label={
                    multiple
                      ? `${group.length} sessions · ${title}`
                      : entry.end && !entry.invoice
                        ? `Edit ${title}`
                        : title
                  }
                  onClick$={() => (multiple ? expand() : toggle(entry))}
                >
                  {multiple && (
                    <span class="work-count">
                      {group.length}
                      <Icon icon={open ? CaretUp : CaretDown} size={11} />
                    </span>
                  )}
                  <span>{title}</span>
                </button>
                <div class="work-meta">
                  <ProjectChip project={project} />
                  <span>{client?.name ?? "Personal"}</span>
                  {project.rates.length > 1 && entry.billable && rate && <span>· {rate.name}</span>}
                  {entry.invoice && (
                    <span>· {w.invoices.find((i) => i.id === entry.invoice)?.number ? "Issued" : "Draft"}</span>
                  )}
                  {detail && <span>{billableLabel(part)}</span>}
                </div>
              </div>
              <small class="work-range">{multiple ? `${group.length} sessions` : range(part)}</small>
              <b class="work-duration">{duration(group.reduce((s, p) => s + p.seconds, 0))}</b>
              {billableButton(part, multiple ? expand : undefined)}
              {entry.end !== null && (
                <Tooltip
                  class="work-round work-resume"
                  tip={active ? "Switch" : "Resume"}
                  onClick$={() =>
                    active
                      ? send("switch_timer", { ...target(active), ...workFrom(entry) })
                      : send("start_timer", workFrom(entry))
                  }
                >
                  <Icon icon={Play} size={13} />
                </Tooltip>
              )}
            </div>
            {multiple && open && (
              <div class="work-intervals">
                {group.map((item) => (
                  <div key={item.entry.id}>
                    <div class="work-interval">
                      <button aria-expanded={editing.value?.id === item.entry.id} onClick$={() => toggle(item.entry)}>
                        {range(item)}
                      </button>
                      <b>{duration(item.seconds)}</b>
                      {billableButton(item)}
                    </div>
                    {editor(item)}
                  </div>
                ))}
              </div>
            )}
            {!multiple && editor(part)}
          </div>
        );
      })}
    </div>
  );
});
