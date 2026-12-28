import { component$, sync$, useId, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import { estimateWork } from "../../../packages/billing/index.ts";
import { duration, taskText } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { CaretRight, Icon, Pencil } from "../../../packages/ui/icon.tsx";
import { EmptyState } from "../../../packages/ui/primitives.tsx";
import { groupTasks, type WorkRow } from "./invoice-work.ts";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { setChecked } from "./selection.ts";

type Props = {
  rows: WorkRow[];
  omitted: Set<string>;
  total: number;
  currency: string;
  zone: string;
  taskNames: Map<string, string>;
  rename$: (ids: string[], name: string) => void;
  omit$: (omitted: Set<string>) => void;
};

export const InvoiceTasks = component$(({ rows, omitted, total, currency, zone, omit$, taskNames, rename$ }: Props) => {
  const expanded = useSignal(new Set<string>());
  const editing = useSignal<string>();
  const field = useSignal<HTMLInputElement>();
  const hint = useId();
  useVisibleTask$(({ track }) => {
    const input = track(() => field.value);
    input?.focus();
    input?.select();
  });
  const tasks = groupTasks(rows, taskNames).map((group) => {
    const included = group.sessions.filter((s) => !omitted.has(s.entry.id));
    const checked = included.length;
    const partial = checked > 0 && checked < group.sessions.length;
    // Keep the row in place while showing the price of only the checked sessions.
    return { ...group, checked, partial, ...(partial ? estimateWork(included) : {}) };
  });
  const subtotals = tasks.reduce((sum, task) => sum + (task.checked ? task.amount : 0), 0);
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
  function checkbox(sessions: WorkRow[], label: string) {
    const ids = sessions.map((row) => row.entry.id);
    const count = ids.filter((id) => !omitted.has(id)).length;
    return (
      <label>
        <input
          aria-label={label}
          type="checkbox"
          checked={count === ids.length}
          ref={(el) => {
            el.indeterminate = count > 0 && count < ids.length;
          }}
          onChange$={(_, el) => omit$(setChecked(omitted, ids, !el.checked))}
        />
      </label>
    );
  }
  return (
    <section class="invoice-tasks" aria-label="Billable work">
      {tasks.length > 0 && (
        <small class="review-hint">
          Uncheck a task or session to omit it from this invoice. Check it again to restore it.
        </small>
      )}
      {!tasks.length && <EmptyState title="No available sessions in this period" />}
      {tasks.map(({ key, sessions, checked, partial, seconds, prices, amount }) => {
        const first = sessions[0];
        const { name, entry } = first;
        const tracked = taskText(entry);
        const nameOnInvoice = taskNames.get(entry.id) || tracked;
        const title = nameOnInvoice || "Untitled";
        const multi = sessions.length > 1;
        const open = expanded.value.has(key);
        const rate = prices.length === 1 ? `${money(prices[0], currency)}/h` : `${prices.length} rates`;
        const editName = editing.value === key;
        const label = <strong>{title}</strong>;
        return (
          <div key={key} class="invoice-task">
            <div class="task-row" data-excluded={!checked}>
              {checkbox(sessions, `Include ${first.day} ${name} · ${title}`)}
              <div class="task-info">
                {editName ? (
                  <input
                    ref={field}
                    aria-label="Task on this invoice"
                    aria-describedby={hint}
                    maxLength={500}
                    placeholder={tracked || "Untitled"}
                    value={nameOnInvoice}
                    onKeyDown$={sync$((event: KeyboardEvent, el: HTMLInputElement) => {
                      if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
                      event.preventDefault();
                      if (event.key === "Escape") el.dataset.cancelled = "";
                      el.blur();
                    })}
                    onBlur$={(_, el) => {
                      const value = el.value.trim();
                      if (!el.hasAttribute("data-cancelled") && value !== nameOnInvoice) {
                        rename$(
                          sessions.map((s) => s.entry.id),
                          value === tracked ? "" : value
                        );
                      }
                      editing.value = undefined;
                    }}
                  />
                ) : (
                  <div class="task-heading">
                    {multi ? (
                      <button
                        class="task-toggle"
                        aria-expanded={open}
                        onClick$={() => (expanded.value = setChecked(expanded.value, [key], !open))}
                      >
                        <Icon icon={CaretRight} size={14} />
                        {label}
                      </button>
                    ) : (
                      label
                    )}
                    <Tooltip
                      class="task-rename"
                      aria-label={`Edit task: ${title}`}
                      tip="Edit name on this invoice"
                      onClick$={() => (editing.value = key)}
                    >
                      <Icon icon={Pencil} size={15} />
                    </Tooltip>
                  </div>
                )}
                {editName ? (
                  <small id={hint}>
                    Only on this invoice{multi ? ` · ${sessions.length} sessions` : ""}. Leave blank to use the
                    Timesheet name.
                  </small>
                ) : (
                  <small>
                    {name} · {multi ? `${sessions.length} sessions` : interval(first)} · {rate}
                    {partial && ` · ${checked} selected`}
                    {!checked && " · Omitted"}
                  </small>
                )}
              </div>
              <span class="task-time">{duration(seconds)}</span>
              <strong>{money(amount, currency)}</strong>
            </div>
            {multi &&
              open &&
              sessions.map((s) => (
                <div class="task-row task-session" key={s.entry.id} data-excluded={omitted.has(s.entry.id)}>
                  {checkbox([s], `Include session ${interval(s)}`)}
                  <span>{interval(s)}</span>
                  <span class="task-time">{duration(s.entry.end! - s.entry.start)}</span>
                  <span>{money(s.price, currency)}/h</span>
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
});
