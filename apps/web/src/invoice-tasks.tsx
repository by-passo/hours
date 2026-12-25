import { component$, useSignal } from "@qwik.dev/core";
import { estimateWork } from "../../../packages/billing/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { CaretRight, Icon } from "../../../packages/ui/icon.tsx";
import { EmptyState } from "../../../packages/ui/primitives.tsx";
import { groupTasks, type WorkRow } from "./invoice-work.ts";
import type { Details } from "./invoice-display.tsx";
import { setChecked } from "./selection.ts";

type Props = {
  rows: WorkRow[];
  selected: Set<string>;
  total: number;
  currency: string;
  zone: string;
  details: Map<string, Details>;
  detail$: (id: string, change: Details) => void;
  change$: (checked: Set<string>) => void;
};

export const InvoiceTasks = component$(
  ({ rows, selected, total, currency, zone, change$, details, detail$ }: Props) => {
    const expanded = useSignal(new Set<string>());
    const tasks = groupTasks(rows).map((group) => {
      const included = group.sessions.filter((s) => selected.has(s.entry.id));
      const checked = included.length;
      const partial = checked > 0 && checked < group.sessions.length;
      // Keep the row in place while showing the price of only the checked sessions.
      return { ...group, checked, partial, ...(partial ? estimateWork(included) : {}) };
    });
    const subtotals = tasks.reduce((sum, task) => sum + (task.checked ? task.amount : 0), 0);
    const all = rows.every(({ entry }) => selected.has(entry.id));
    const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone });
    const time = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: zone
    });
    function interval({ entry, day: start, endDay }: WorkRow) {
      const from = entry.start * 1000;
      const end = entry.end! * 1000;
      const sameDay = start === endDay && day.format(from) === day.format(end);
      return `${day.format(from)} · ${time.format(from)} – ${sameDay ? "" : day.format(end) + " · "}${time.format(end)}`;
    }
    function publicDetails(row: WorkRow) {
      const id = row.entry.id;
      const current = details.get(id);
      return (
        <details class="entry-public">
          <summary>{current?.description || current?.tags ? "Edit public details" : "Add public details"}</summary>
          <div class="invoice-pair">
            <label>
              Entry description
              <input
                maxLength={300}
                value={current?.description ?? ""}
                onInput$={(_, el) => detail$(id, { description: el.value })}
              />
            </label>
            <label>
              Tags
              <input
                maxLength={160}
                value={current?.tags ?? ""}
                onInput$={(_, el) => detail$(id, { tags: el.value })}
              />
            </label>
          </div>
          <small>Choose the matching fields under Display time to include these in the PDF.</small>
        </details>
      );
    }
    function checkbox(sessions: WorkRow[], label: string) {
      const ids = sessions.map((row) => row.entry.id);
      const count = ids.filter((id) => selected.has(id)).length;
      return (
        <label>
          <input
            aria-label={label}
            type="checkbox"
            checked={count === ids.length}
            ref={(el) => {
              el.indeterminate = count > 0 && count < ids.length;
            }}
            onChange$={(_, el) => change$(setChecked(selected, ids, el.checked))}
          />
        </label>
      );
    }
    return (
      <section class="invoice-tasks" aria-label="Billable work">
        <div class="invoice-work-title row">
          <h2>Billable work</h2>
          <button disabled={!rows.length} onClick$={() => change$(new Set(all ? [] : rows.map((r) => r.entry.id)))}>
            {all && rows.length ? "Clear selection" : "Select all"}
          </button>
        </div>
        {!tasks.length && <EmptyState title="No available sessions in this period" />}
        {tasks.map(({ key, sessions, checked, partial, seconds, prices, amount }) => {
          const first = sessions[0];
          const { name, task, entry } = first;
          const title = task || entry.memo.trim() || "Untitled";
          const multi = sessions.length > 1;
          const open = expanded.value.has(key);
          const rate = prices.length === 1 ? `${money(prices[0], currency)}/h` : `${prices.length} rates`;
          const info = (
            <span class="task-info">
              <strong>{title}</strong>
              {task && entry.memo && task !== entry.memo && <span>{entry.memo}</span>}
              <small>
                {name} · {multi ? `${sessions.length} sessions` : interval(first)} · {rate}
                {partial && ` · ${checked} selected`}
              </small>
            </span>
          );
          return (
            <div key={key} class="invoice-task">
              <div class="task-row" data-excluded={!checked}>
                {checkbox(sessions, `Include ${first.day} ${name} · ${title}`)}
                {multi ? (
                  <button
                    class="task-toggle"
                    aria-expanded={open}
                    onClick$={() => (expanded.value = setChecked(expanded.value, [key], !open))}
                  >
                    <Icon icon={CaretRight} size={14} />
                    {info}
                  </button>
                ) : (
                  info
                )}
                <span class="task-time">{duration(seconds)}</span>
                <strong>{money(amount, currency)}</strong>
              </div>
              {!multi && publicDetails(first)}
              {multi &&
                open &&
                sessions.map((s) => (
                  <div class="task-row task-session" key={s.entry.id} data-excluded={!selected.has(s.entry.id)}>
                    {checkbox([s], `Include session ${interval(s)}`)}
                    <span>{interval(s)}</span>
                    <span class="task-time">{duration(s.entry.end! - s.entry.start)}</span>
                    <span>{money(s.price, currency)}/h</span>
                    {publicDetails(s)}
                  </div>
                ))}
            </div>
          );
        })}
        {total > 0 && total !== subtotals && (
          <small>
            Task estimates add up to {money(subtotals, currency)}. The invoice rounds once per public description and
            rate, giving {money(total, currency)}.
          </small>
        )}
      </section>
    );
  }
);
