import { $, component$, Fragment, sync$, useId, useSignal } from "@qwik.dev/core";
import { CalendarDots, CaretLeft, CaretRight, Icon } from "./icon.tsx";
import "./date-picker.css";

type Props = {
  // Local day starts, in seconds. Supplying the displayed Monday–Sunday
  // range selects the whole week while preserving the chosen day.
  value: number;
  today: number;
  weekLabel?: string;
  onChange$: (start: number) => void;
};

const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric"
});
const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "full" });
const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const weekday = (date: Date) => (date.getDay() + 6) % 7;

// Construct each local day independently. Moving by 24 hours can land on
// the wrong date, and moving one month from the 31st can skip February.
function moveMonth(date: Date, delta: number) {
  const year = date.getFullYear();
  const month = date.getMonth() + delta;
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(date.getDate(), last));
}

export const DatePicker = component$(({ value, today, weekLabel, onChange$ }: Props) => {
  const id = useId();
  const picker = useSignal<HTMLDivElement>();
  const trigger = useSignal<HTMLButtonElement>();
  const cursor = useSignal<Date>();
  const selected = new Date(value * 1000);
  const active = cursor.value ?? selected;
  const month = active.getMonth();
  const dateAt = (day: number) => new Date(active.getFullYear(), month, day);
  const first = 1 - weekday(dateAt(1));
  const label = weekLabel ?? dayLabel.format(selected);
  const action = weekLabel ? "Choose week" : "Choose day";

  function page(delta: number) {
    cursor.value = moveMonth(cursor.value ?? selected, delta);
  }
  function choose(date: Date) {
    onChange$(date.getTime() / 1000);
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
        aria-label={`${action}: ${label}`}
      >
        <Icon icon={CalendarDots} size={17} />
        <span aria-live="polite">{label}</span>
      </button>
      <div
        id={id}
        ref={picker}
        class="date-picker"
        role="dialog"
        aria-label={action}
        popover="auto"
        onBeforeToggle$={(event) => {
          if (event.newState === "closed") cursor.value = undefined;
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
          <button type="button" aria-label="Previous month" onClick$={() => page(-1)}>
            <Icon icon={CaretLeft} size={18} />
          </button>
          <strong id={`${id}-month`} aria-live="polite">
            {monthLabel.format(active)}
          </strong>
          <button type="button" aria-label="Next month" onClick$={() => page(1)}>
            <Icon icon={CaretRight} size={18} />
          </button>
        </div>
        <div
          role="grid"
          aria-labelledby={`${id}-month`}
          aria-activedescendant={`${id}-${active.getTime()}`}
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
              const date = cursor.value ?? selected;
              if (key === "Enter" || key === " ") return choose(date);
              const days: Record<string, number> = {
                ArrowLeft: -1,
                ArrowRight: 1,
                ArrowUp: -7,
                ArrowDown: 7,
                Home: -weekday(date),
                End: 6 - weekday(date)
              };
              if (key in days) cursor.value = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days[key]);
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
          {Array.from({ length: 6 }, (_, row) => {
            const start = first + row * 7;
            const inWeek = !!weekLabel && dateAt(start) <= selected && selected < dateAt(start + 7);
            return (
              <div key={row} role="row">
                {Array.from({ length: 7 }, (_, column) => {
                  const date = dateAt(start + column);
                  const seconds = date.getTime() / 1000;
                  return (
                    <div
                      key={column}
                      role="gridcell"
                      id={`${id}-${date.getTime()}`}
                      aria-label={fullDate.format(date)}
                      aria-selected={inWeek || seconds === value}
                      aria-current={seconds === today ? "date" : undefined}
                      data-outside={date.getMonth() !== month}
                      data-anchor={seconds === value}
                      data-active={date.getTime() === active.getTime()}
                      onClick$={() => choose(date)}
                    >
                      {date.getDate()}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </Fragment>
  );
});
