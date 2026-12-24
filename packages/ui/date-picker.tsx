import { $, component$, Fragment, sync$, useId, useSignal } from "@qwik.dev/core";
import { CalendarDots, CaretLeft, CaretRight, Icon } from "./icon.tsx";
import "./date-picker.css";

type Props = {
  // Calendar dates, not instants. The caller chooses whose "today" to show.
  value: string;
  today: string;
  min?: string;
  max?: string;
  field?: string;
  clearable?: boolean;
  weekLabel?: string;
  onChange$: (day: string) => void;
};

const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC"
});
const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const weekday = (date: Date) => (date.getUTCDay() + 6) % 7;

// Work on the civil date throughout. Stepping the viewer's clock by 24 hours
// can land on the wrong day; stepping one month from the 31st can skip February.
function moveMonth(date: Date, delta: number) {
  const next = new Date(date);
  next.setUTCMonth(date.getUTCMonth() + delta + 1, 0);
  next.setUTCDate(Math.min(date.getUTCDate(), next.getUTCDate()));
  return next;
}

export const DatePicker = component$(({ value, today, min, max, field, clearable, weekLabel, onChange$ }: Props) => {
  const id = useId();
  const picker = useSignal<HTMLDivElement>();
  const trigger = useSignal<HTMLButtonElement>();
  const cursor = useSignal<Date>();
  const current = new Date(today);
  const selected = value ? new Date(value) : current;
  const earliest = new Date(min ?? "0001-01-01");
  const latest = new Date(max ?? "9999-12-31");
  const clamp = (day: Date) => (day < earliest ? earliest : day > latest ? latest : day);
  const active = clamp(cursor.value ?? selected);
  const month = active.getUTCMonth();
  const dateAt = (day: number) => {
    const date = new Date(active);
    date.setUTCDate(day);
    return date;
  };
  const first = 1 - weekday(dateAt(1));
  const label = field ? `Choose ${field.toLowerCase()}` : (weekLabel ?? dayLabel.format(selected));
  const action = field ? "Choose date" : weekLabel ? "Choose week" : "Choose day";

  function page(delta: number) {
    cursor.value = clamp(moveMonth(cursor.value ?? active, delta));
  }
  function choose(date?: Date) {
    if (date && (date < earliest || date > latest)) return;
    onChange$(date ? date.toISOString().slice(0, 10) : "");
    picker.value?.hidePopover();
    trigger.value?.focus({ preventScroll: true });
  }
  return (
    <Fragment key="date-picker">
      <button
        type="button"
        ref={trigger}
        class="date-trigger"
        popovertarget={id}
        aria-haspopup="dialog"
        aria-label={field ? undefined : `${action}: ${label}`}
      >
        <Icon icon={CalendarDots} size={17} />
        <span aria-live={field ? undefined : "polite"}>{label}</span>
      </button>
      <div
        id={id}
        ref={picker}
        class="date-picker"
        role="dialog"
        aria-label={action}
        popover="auto"
        stoppropagation:keydown
        onBeforeToggle$={(event) => {
          cursor.value = event.newState === "open" ? clamp(selected) : undefined;
        }}
        onKeyDown$={(event, el) => {
          // Let Tab move first. Closing on blur would reopen the picker
          // when the trigger receives focus just before a second click.
          if (event.key === "Tab") {
            requestAnimationFrame(() => {
              if (el.matches(":popover-open:not(:focus-within)")) el.hidePopover();
            });
          }
        }}
      >
        <div class="date-month">
          <button type="button" aria-label="Previous month" disabled={dateAt(1) <= earliest} onClick$={() => page(-1)}>
            <Icon icon={CaretLeft} size={18} />
          </button>
          <strong id={`${id}-month`} aria-live="polite">
            {monthLabel.format(active)}
          </strong>
          <button
            type="button"
            aria-label="Next month"
            disabled={moveMonth(dateAt(1), 1) > latest}
            onClick$={() => page(1)}
          >
            <Icon icon={CaretRight} size={18} />
          </button>
        </div>
        <div
          role="grid"
          aria-labelledby={`${id}-month`}
          aria-activedescendant={cursor.value ? `${id}-${active.getTime()}` : undefined}
          aria-multiselectable={!!weekLabel}
          tabIndex={0}
          autoFocus
          onKeyDown$={[
            sync$((event: KeyboardEvent) => {
              if (event.altKey || event.metaKey || event.ctrlKey) return;
              if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown|Enter| )$/.test(event.key))
                event.preventDefault();
            }),
            $((event: KeyboardEvent) => {
              if (!event.defaultPrevented) return;
              const { key } = event;
              if (key === "PageUp" || key === "PageDown") {
                return page((key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1));
              }
              const date = cursor.value ?? active;
              if (key === "Enter" || key === " ") return choose(date);
              const days: Record<string, number> = {
                ArrowLeft: -1,
                ArrowRight: 1,
                ArrowUp: -7,
                ArrowDown: 7,
                Home: -weekday(date),
                End: 6 - weekday(date)
              };
              if (key in days) {
                const next = new Date(date);
                next.setUTCDate(date.getUTCDate() + days[key]);
                cursor.value = clamp(next);
              }
            })
          ]}
        >
          <div role="row">
            {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => (
              <span key={name} role="columnheader">
                {name}
              </span>
            ))}
          </div>
          {cursor.value &&
            Array.from({ length: 6 }, (_, row) => {
              const start = first + row * 7;
              const inWeek = !!weekLabel && dateAt(start) <= selected && selected < dateAt(start + 7);
              return (
                <div key={row} role="row">
                  {Array.from({ length: 7 }, (_, column) => {
                    const date = dateAt(start + column);
                    const anchor = !!value && date.getTime() === selected.getTime();
                    return (
                      <div
                        key={column}
                        role="gridcell"
                        id={`${id}-${date.getTime()}`}
                        aria-label={fullDate.format(date)}
                        aria-selected={inWeek || anchor}
                        aria-current={date.getTime() === current.getTime() ? "date" : undefined}
                        aria-disabled={date < earliest || date > latest}
                        data-outside={date.getUTCMonth() !== month}
                        data-anchor={anchor}
                        data-active={date.getTime() === active.getTime()}
                        onClick$={() => choose(date)}
                      >
                        {date.getUTCDate()}
                      </div>
                    );
                  })}
                </div>
              );
            })}
        </div>
        {clearable && (
          <button type="button" class="date-clear" onClick$={() => choose()}>
            Clear date
          </button>
        )}
      </div>
    </Fragment>
  );
});
