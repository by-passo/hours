import { component$, useSignal } from "@qwik.dev/core";
import { duration, localDay } from "../../../packages/tracking/index.ts";
import { money, now, type Send } from "../../../packages/ui/common.tsx";
import { DatePicker } from "../../../packages/ui/date-picker.tsx";
import { ArrowRight, CaretLeft, CaretRight, Icon } from "../../../packages/ui/icon.tsx";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { Calendar } from "./work-calendar.tsx";
import { EntryList } from "./work-entries.tsx";
import { PerspectiveHeader, type PerspectiveProps } from "./perspective-header.tsx";
import { personalClient, projectChoices } from "./perspective.ts";
import {
  dateLabel,
  hoursMinutes,
  midnight,
  reportTotals,
  weekday,
  WeekMatrix,
  workWeek,
  type Day
} from "./work-week.tsx";
import "./work.css";

export { Projects } from "./projects.tsx";

type Props = PerspectiveProps & { send: Send };
const views = [
  { label: "Day", value: "Day" },
  { label: "Week", value: "Week" },
  { label: "Calendar", value: "Calendar" }
] as const;
type View = (typeof views)[number]["value"];
const weekLabel = (days: Day[]) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).formatRange(
    days[0].start * 1000,
    days[6].start * 1000
  );

export const Tracking = component$((props: Props & { reports: boolean }) => {
  const { w, send, reports } = props;
  const perspective = props.perspective.value;
  const view = useSignal<View>(() => {
    const last = localStorage.getItem("view");
    return views.find(({ value }) => value === last)?.value ?? "Calendar";
  });
  const anchor = useSignal<number | null>(null);
  const reportDay = useSignal<number | null>(null);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const at = now();
  const today = midnight(at);
  const selected = anchor.value ?? today;
  const selectedClient = w.clients.find((client) => client.id === perspective.client);
  const visibleProjects = new Set(projectChoices(w, perspective.client).map((choice) => choice.id));
  const week = workWeek(w, selected, at, {
    completedOnly: reports,
    client: perspective.client === personalClient ? null : perspective.client || undefined,
    project: perspective.project || undefined
  });
  const day = week.days.find((d) => d.start === selected)!;
  const single = !reports && view.value === "Day";
  const change = (next: View) => {
    view.value = next;
    localStorage.setItem("view", next);
  };
  const selectDay = (start: number) => {
    anchor.value = start;
    change("Day");
  };
  const move = (direction: number) => {
    // Consecutive clicks can arrive before the next render.
    anchor.value = direction ? midnight(anchor.value ?? today, direction * (single ? 1 : 7)) : null;
    reportDay.value = null;
  };
  const previous = (
    <Tooltip key="previous" class="work-icon" tip={single ? "Previous day" : "Previous week"} onClick$={() => move(-1)}>
      <Icon icon={CaretLeft} size={18} />
    </Tooltip>
  );
  const next = (
    <Tooltip key="next" class="work-icon" tip={single ? "Next day" : "Next week"} onClick$={() => move(1)}>
      <Icon icon={CaretRight} size={18} />
    </Tooltip>
  );
  const reset = (
    <button class="work-today" onClick$={() => move(0)}>
      Today
    </button>
  );
  if (reports) {
    const clients = selectedClient ? [selectedClient] : perspective.client ? [] : w.clients;
    const { billable, unbilled } = reportTotals(clients, week.days);
    const peak = Math.max(...week.days.map((d) => d.seconds));
    const detail = week.days.find((d) => d.start === reportDay.value);
    return (
      <div class="work">
        <PerspectiveHeader
          key="perspective-header"
          {...props}
          title="Reports"
          description="Explore completed time and uninvoiced estimates."
          changePerspective$={(value) => {
            reportDay.value = null;
            props.changePerspective$(value);
          }}
        />
        <div class="work-toolbar work-report-toolbar" role="group" aria-label="Report controls">
          <div class="work-report-pager">
            {previous}
            {next}
            {reset}
          </div>
          <span class="work-report-range" aria-live="polite" aria-atomic="true">
            {weekLabel(week.days)}
          </span>
        </div>
        <section class="work-surface work-report" aria-label="Weekly report">
          <div class="work-stats">
            <div>
              <small>Total time</small>
              <strong>{duration(week.seconds)}</strong>
            </div>
            {Array.from(billable, ([currency, amount]) => (
              <div key={currency}>
                <small>Billable · {currency}</small>
                <strong>{money(amount, currency)}</strong>
              </div>
            ))}
          </div>
          <div class="work-bars" role="group" aria-label="Hours and minutes by weekday">
            {week.days.map(({ start, seconds }) => (
              <button
                key={start}
                aria-label={`${weekday(start)}, ${duration(seconds)}`}
                aria-pressed={detail?.start === start}
                onClick$={() => (reportDay.value = reportDay.value === start ? null : start)}
              >
                <span>{seconds ? hoursMinutes(seconds) : "–"}</span>
                <i style={{ height: `${seconds ? Math.max(4, (92 * seconds) / peak) : 2}px` }} />
                <span>{weekday(start).slice(0, 3)}</span>
              </button>
            ))}
          </div>
        </section>
        {detail && (
          <section key={detail.start}>
            <div class="work-subheading row">
              <h2>{weekday(detail.start)}</h2>
              <button onClick$={() => (reportDay.value = null)}>Clear day</button>
            </div>
            <div class="work-surface">
              <EntryList w={w} send={send} parts={detail.parts} />
            </div>
          </section>
        )}
        <div class="work-subheading row">
          <h2>Uninvoiced this week</h2>
          <a href="/invoices">
            Review invoices <Icon icon={ArrowRight} size={14} />
          </a>
        </div>
        <section class="work-surface" aria-label="Uninvoiced estimates">
          {!unbilled.length && <p class="work-empty">No client billing set up.</p>}
          {unbilled.map(({ client: c, seconds, amount }) => (
            <div class="work-unbilled row" key={c.id}>
              <div>
                <strong>{c.name}</strong>
                <small>{duration(seconds)} billable</small>
              </div>
              <div>
                <strong>
                  {money(amount, c.currency)} {c.currency}
                </strong>
                <small>Estimate</small>
              </div>
            </div>
          ))}
        </section>
      </div>
    );
  }
  return (
    <div class="work">
      <PerspectiveHeader
        key="perspective-header"
        {...props}
        title="Timesheet"
        description="Review your tracked time by day or week."
      />
      <div class="work-toolbar row work-timesheet-toolbar">
        <div class="work-inline">
          <div class="work-pager">
            {previous}
            <DatePicker
              key="timesheet-date"
              value={localDay(selected, zone)}
              today={localDay(today, zone)}
              weekLabel={single ? undefined : weekLabel(week.days)}
              onChange$={(date) => (anchor.value = Date.parse(`${date}T00:00`) / 1000)}
            />
            {next}
          </div>
          {reset}
        </div>
        <div class="work-inline work-view-controls">
          <SegmentedTabs label="Timesheet view" items={views} value={view.value} onChange$={change} />
          <div class="work-inline work-total">
            <small>{zone}</small>
            <small>{single ? "Day" : "Week"} total</small>
            <b>{duration(single ? day.seconds : week.seconds)}</b>
          </div>
        </div>
      </div>
      {view.value === "Calendar" ? (
        <Calendar
          key={week.days[0].start}
          w={w}
          send={send}
          days={week.days}
          today={today}
          selected={selected}
          select$={selectDay}
        />
      ) : view.value === "Week" ? (
        <WeekMatrix
          w={w}
          days={week.days}
          projects={w.projects.filter(
            (project) => visibleProjects.has(project.id) && (!perspective.project || project.id === perspective.project)
          )}
          select$={selectDay}
        />
      ) : (
        <section class="work-surface" key={selected}>
          <header class="work-day row">
            <h2>
              {selected === today ? "Today" : selected === midnight(today, -1) ? "Yesterday" : weekday(selected)}
              <span>{dateLabel(selected)}</span>
            </h2>
            <b>{duration(day.seconds)}</b>
          </header>
          <EntryList w={w} send={send} parts={day.parts} grouped />
        </section>
      )}
    </div>
  );
});
