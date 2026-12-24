import { component$, useConstant, useId, useSignal } from "@qwik.dev/core";
import type { Period, Schedule } from "../../../packages/billing/calendar.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { CalendarDots, Check, Icon, X } from "../../../packages/ui/icon.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { periodLabel, periodUnit } from "./period-labels.ts";
import { invoicePeriods, type WorkRow } from "./invoice-work.ts";

type Props = {
  schedule: Schedule;
  today: string;
  first: string;
  rows: WorkRow[];
  value: Period;
  change$: (period: Period) => void;
};

export const InvoicePeriods = component$(({ schedule, today, first, rows, value, change$ }: Props) => {
  const id = useId();
  const dialog = useSignal<HTMLDialogElement>();
  const open = useSignal(false);
  const withWork = useSignal(false);
  const limit = useSignal(24);
  // The editor pins its work snapshot and remounts this picker on project/day changes.
  const periods = useConstant(() => invoicePeriods(schedule, today, first, rows));
  const unit = periodUnit(schedule.cycle);
  const title = `All ${unit}s`;
  const matches = (p: Period) => p.from === value.from && p.through === value.through;
  const available = periods.filter((p) => p.count);
  const active = available.find(matches);
  const recent = available.slice(0, 4);
  if (active && !recent.includes(active)) recent[3] = active;
  const listed = withWork.value ? available : periods;
  const shown = listed.slice(0, limit.value);
  const peak = Math.max(1, ...shown.map((p) => Math.max(...p.days)));
  function select({ from, through }: Period) {
    change$({ from, through });
    dialog.value?.close();
  }
  return (
    <div class="invoice-periods" role="group" aria-label="Billing periods">
      <div class="period-shortcuts">
        {!recent.length && <small>No available work</small>}
        {recent.map((p) => (
          <Tooltip
            key={p.from}
            tip={`${periodLabel(p)} · ${duration(p.seconds)}`}
            aria-label={p.label}
            aria-pressed={matches(p)}
            onClick$={() => select(p)}
          >
            {p.label}
          </Tooltip>
        ))}
      </div>
      <button
        class="period-more"
        aria-haspopup="dialog"
        aria-label={title}
        aria-expanded={open.value}
        onClick$={(_, button) => {
          limit.value = 24;
          withWork.value = false;
          open.value = true;
          button.focus({ preventScroll: true });
          dialog.value?.showModal();
        }}
      >
        <Icon icon={CalendarDots} /> <span>{title}</span>
      </button>
      <dialog
        ref={dialog}
        class="workspace-dialog period-dialog"
        aria-labelledby={id}
        onClose$={() => (open.value = false)}
      >
        <div class="row">
          <h2 id={id}>{title}</h2>
          <button aria-label="Close periods" onClick$={() => dialog.value?.close()}>
            <Icon icon={X} />
          </button>
        </div>
        <div class="row period-legend">
          <small>Available time by start day</small>
          <label class="row">
            <input
              type="checkbox"
              checked={withWork.value}
              onChange$={(_, el) => {
                withWork.value = el.checked;
                limit.value = 24;
              }}
            />
            With work only
          </label>
        </div>
        {open.value && (
          <div key={String(withWork.value)} class="period-list">
            {!shown.length && <p>No available sessions.</p>}
            {!!shown.length && schedule.cycle === "weekly" && (
              <div class="period-columns" aria-hidden="true">
                <span>Week</span>
                <span class="period-bars">
                  {Array.from("MTWTFSS", (letter, i) => (
                    <span key={i}>{letter}</span>
                  ))}
                </span>
                <span>Billable</span>
              </div>
            )}
            {shown.map((p) => (
              <button
                key={p.from}
                class="period-row"
                disabled={!p.count}
                aria-pressed={matches(p)}
                onClick$={() => select(p)}
              >
                <Icon icon={Check} size={14} />
                <span>
                  <strong>{p.label}</strong>
                  <small>{periodLabel(p)}</small>
                </span>
                <span class="period-bars" aria-hidden="true">
                  {p.days.map((seconds, i) => (
                    <span key={i} data-work={seconds > 0} style={{ height: `${(100 * seconds) / peak}%` }} />
                  ))}
                </span>
                <span>
                  {p.count ? (
                    <>
                      <strong>{duration(p.seconds)}</strong>
                      <small>
                        {p.count} {p.count === 1 ? "session" : "sessions"}
                      </small>
                    </>
                  ) : (
                    <small>No available work</small>
                  )}
                </span>
              </button>
            ))}
            {listed.length > shown.length && (
              <button class="period-older" onClick$={() => (limit.value += 24)}>
                Show earlier {unit}s
              </button>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
});
