import { component$, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { ink, type Send } from "../../../packages/ui/common.tsx";
import { Icon, X } from "../../../packages/ui/icon.tsx";
import { ProjectChip } from "../../../packages/ui/primitives.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { billableLabel, EntryList, range } from "./work-entries.tsx";
import { calendarLayout, dateLabel, hoursMinutes, weekday, type Day, type Part } from "./work-week.tsx";

type CalendarProps = {
  w: Workspace;
  send: Send;
  days: Day[];
  today: number;
  selected: number;
  select$: (start: number) => void;
};
function EventTip({ part }: { part: Part }) {
  return (
    <div class="work-tip">
      <div class="row">
        <ProjectChip project={part.project} />
        <span>{part.client?.name ?? "Personal"}</span>
      </div>
      <strong>{part.entry.memo || "Untitled"}</strong>
      <div class="row">
        <span>{range(part)}</span>
        <b>{duration(part.seconds)}</b>
      </div>
      <small>{billableLabel(part)}</small>
    </div>
  );
}

export const Calendar = component$(({ w, send, days, today, selected, select$ }: CalendarProps) => {
  const scroll = useSignal<HTMLDivElement>();
  const close = useSignal<HTMLButtonElement>();
  const selection = useSignal("");
  const { hours, columns, hourHeight } = calendarLayout(days);
  const key = (part: Part) => `${part.start}:${part.entry.id}`;
  const current = days.flatMap((day) => day.parts).find((part) => key(part) === selection.value);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const offset = new Intl.DateTimeFormat("en-US", { timeZoneName: "shortOffset" })
    .formatToParts(new Date(selected * 1000))
    .find((part) => part.type === "timeZoneName")?.value;
  useVisibleTask$(() => {
    const area = scroll.value;
    if (area && area.scrollWidth > area.clientWidth) {
      const index = days.findIndex((day) => day.start === selected);
      area.scrollLeft = (area.scrollWidth - 49) * ((index + 0.5) / 7) - (area.clientWidth - 49) / 2;
    }
  });
  useVisibleTask$(
    ({ track }) => {
      if (track(selection)) close.value?.focus();
    },
    { strategy: "document-ready" }
  );
  function clear() {
    scroll.value?.querySelector<HTMLButtonElement>(".work-event[aria-pressed=true]")?.focus();
    selection.value = "";
  }
  return (
    <div class="work-calendar-panel">
      {current && (
        <section class="work-surface work-pop" aria-label="Selected entry" key={key(current)}>
          <div class="row">
            <small>
              {weekday(current.start)} · {range(current)}
            </small>
            <button class="work-icon" ref={close} aria-label="Close entry" onClick$={clear}>
              <Icon icon={X} />
            </button>
          </div>
          <EntryList w={w} send={send} parts={[current]} detail />
        </section>
      )}
      <div
        class="work-surface work-scroll work-calendar"
        key="calendar"
        ref={scroll}
        role="region"
        aria-label="Weekly time calendar"
        tabIndex={0}
        document:onKeyDown$={(event) => {
          if (event.key !== "Escape") return;
          if (event.target instanceof Element && event.target.closest(".work-editor, [popover]")) return;
          if (selection.value) clear();
        }}
      >
        <div class="work-grid" style={{ "--hour": `${hourHeight}px` }}>
          <div class="work-head">
            <span aria-label={`Local time · ${zone}`}>{offset}</span>
            {days.map((day) => (
              <button
                key={day.start}
                aria-current={day.start === today ? "date" : undefined}
                aria-label={`View ${dateLabel(day.start)}, ${duration(day.seconds)}`}
                onFocus$={(_, button) => {
                  if (button.matches(":focus-visible")) button.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
                onClick$={() => select$(day.start)}
              >
                <span>
                  {weekday(day.start).slice(0, 3)} <strong>{new Date(day.start * 1000).getDate()}</strong>
                </span>
                <b>{hoursMinutes(day.seconds)}</b>
              </button>
            ))}
          </div>
          <div class="work-slots">
            <div class="work-axis">
              {hours.map((hour) => (
                <span key={hour}>{String(hour).padStart(2, "0")}:00</span>
              ))}
            </div>
            {columns.map((blocks, i) => (
              <div class="work-column" key={days[i].start} data-today={days[i].start === today}>
                {blocks.map(({ part, top, height, lane, lanes }) => {
                  const { project, entry } = part;
                  const id = key(part);
                  const running = entry.end === null && days[i].start === today;
                  const label = `${entry.memo || "Untitled"} · ${project.name} · ${part.client?.name ?? "Personal"} · ${range(part)} · ${duration(part.seconds)} · ${billableLabel(part)}`;
                  return (
                    <div key={id}>
                      <Tooltip
                        key={id}
                        class="work-event"
                        data-short={height < 38}
                        aria-pressed={id === selection.value}
                        aria-label={label}
                        tip={selection.value === id ? undefined : label}
                        style={{
                          top: `${top}px`,
                          height: `${height}px`,
                          left: `calc(${(100 * lane) / lanes}% + 2px)`,
                          right: `calc(${(100 * (lanes - lane - 1)) / lanes}% + 2px)`,
                          backgroundColor: project.color,
                          color: ink(project.color)
                        }}
                        onClick$={() => {
                          selection.value = selection.value === id ? "" : id;
                        }}
                      >
                        <strong>{entry.memo || "Untitled"}</strong>
                        {height > 56 && <span>{project.name}</span>}
                        {height > 73 && <span>{hoursMinutes(part.seconds)}</span>}
                        <div q:slot="detail">
                          <EventTip part={part} />
                        </div>
                      </Tooltip>
                      {running && (
                        <span class="work-now" style={{ top: `${top + height}px` }}>
                          In progress
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});
