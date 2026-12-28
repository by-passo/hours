import { component$, Fragment, sync$, useComputed$, useSignal, useTask$, useVisibleTask$ } from "@qwik.dev/core";
import type { Entry } from "../../../../packages/contracts/index.ts";
import type { HistoryRange } from "../../../../packages/contracts/extension.ts";
import { duration, taskText } from "../../../../packages/tracking/index.ts";
import { Appearance, type Theme } from "../../../../packages/ui/appearance.tsx";
import { logo, now, target, tick, workFrom, type Send } from "../../../../packages/ui/common.tsx";
import { ArrowSquareOut, CaretDown, Clock, CurrencyDollar, Icon, Play } from "../../../../packages/ui/icon.tsx";
import { ProjectChip } from "../../../../packages/ui/primitives.tsx";
import { Timer, type TimerData } from "../../../../packages/ui/timer.tsx";
import { Tooltip } from "../../../../packages/ui/tooltip.tsx";
import { historyRange, popupDays, stripDays, type SessionGroup } from "./history.ts";
import "./weekly.css";

type PopupProject = TimerData["projects"][number] & { clientName?: string };
export type PopupData = TimerData & {
  workspace: string;
  projects: PopupProject[];
  history?: HistoryRange & { hasEarlier: boolean; canReadEarlier: boolean };
};
type Props = {
  data: PopupData;
  send: Send;
  loadOlder$: (range: HistoryRange) => Promise<PopupData>;
  server: string;
  disconnect$: () => void;
  mode: Theme;
  change$: (mode: Theme) => void;
  error: string;
};

const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long" });
const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const hoursMinutes = (seconds: number) => duration(seconds).slice(0, -3).replace(/^0/, "");

type RowProps = {
  group: SessionGroup;
  dayEnd: number;
  project?: PopupProject;
  active?: Entry;
  send: Send;
};

const SessionRow = component$(({ group, dayEnd, project, active, send }: RowProps) => {
  const expanded = useSignal(false);
  const { parts, seconds } = group;
  const { entry } = parts[0];
  const title = taskText(entry) || "Untitled";
  const multiple = parts.length > 1;
  const action = active ? "Switch" : "Resume";
  return (
    <div class="weekly-group">
      <div class="weekly-row">
        <div class="weekly-work">
          {multiple ? (
            <button
              class="weekly-description"
              aria-label={`${parts.length} sessions · ${title}`}
              aria-expanded={expanded.value}
              onClick$={() => (expanded.value = !expanded.value)}
            >
              <span class="weekly-count">
                {parts.length}
                <Icon icon={CaretDown} size={11} />
              </span>
              <span>{title}</span>
            </button>
          ) : (
            <div class="weekly-description">{title}</div>
          )}
          {project && (
            <div class="weekly-meta">
              <ProjectChip project={project} />
              {project.clientName && <span>{project.clientName}</span>}
            </div>
          )}
        </div>
        <b>{duration(seconds)}</b>
        <span
          class="weekly-billable"
          role="img"
          aria-label={entry.billable ? "Billable" : "Non-billable"}
          data-billable={String(entry.billable)}
        >
          <Icon icon={CurrencyDollar} />
        </span>
        {entry.end === null ? (
          <span class="weekly-live" role="img" aria-label="Timer running">
            <Icon icon={Clock} />
          </span>
        ) : (
          <Tooltip
            class="weekly-resume"
            tip={`${action} · ${title}`}
            aria-label={action}
            onClick$={() =>
              active
                ? send("switch_timer", { ...target(active), ...workFrom(entry) })
                : send("start_timer", workFrom(entry))
            }
          >
            <Icon icon={Play} size={14} />
          </Tooltip>
        )}
      </div>
      {multiple && expanded.value && (
        <div class="weekly-intervals">
          {parts.map((part) => (
            <div key={part.entry.id}>
              <span>
                {time.format(part.start * 1000)} – {part.end === dayEnd ? "24:00" : time.format(part.end * 1000)}
              </span>
              <b>{duration(part.end - part.start)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

const History = component$((props: Pick<Props, "data" | "send" | "loadOlder$">) => {
  const at = useSignal(now());
  const oldest = useSignal(props.data.history?.from ?? historyRange(at.value).from);
  const older = useSignal<Entry[]>([]);
  const pages = useSignal(0);
  const more = useSignal(props.data.history?.hasEarlier ?? false);
  const loading = useSignal(false);
  const failure = useSignal("");
  const alive = useSignal(true);
  const all = useComputed$(() => {
    const from = props.data.history?.from;
    const entries = new Map(
      older.value
        .filter((entry) => entry.end !== null && (from === undefined || entry.end <= from))
        .map((entry) => [entry.id, entry])
    );
    for (const entry of props.data.entries) entries.set(entry.id, entry);
    return [...entries.values()];
  });
  const days = useComputed$(() => popupDays(all.value, at.value, oldest.value));
  const today = useComputed$(() => days.value.at(-1)!.start);
  const selected = useSignal(today.value);
  const current = useComputed$(() =>
    days.value.some((day) => day.start === selected.value) ? selected.value : today.value
  );
  const list = useSignal<HTMLDivElement>();
  const active = props.data.entries.find((entry) => entry.end === null);
  const projects = new Map(props.data.projects.map((project) => [project.id, project]));

  useTask$(({ track, cleanup }) => {
    const running = track(() => props.data.entries.some((entry) => entry.end === null));
    at.value = now();
    const clock = window.setInterval(
      () => {
        if (running) tick();
        at.value = now();
      },
      running ? 1000 : 60_000
    );
    cleanup(() => window.clearInterval(clock));
  });
  useTask$(({ track }) => {
    const history = track(() => props.data.history);
    if (history && pages.value === 0) {
      oldest.value = history.from;
      more.value = history.hasEarlier;
    }
  });
  useTask$(({ cleanup }) =>
    cleanup(() => {
      alive.value = false;
    })
  );

  async function loadOlder() {
    if (loading.value || !more.value) return;
    const range = historyRange(at.value, oldest.value);
    if (range.from < 0) {
      more.value = false;
      return;
    }
    loading.value = true;
    failure.value = "";
    try {
      const result = await props.loadOlder$(range);
      if (!alive.value) return;
      if (!result.history || result.history.from !== range.from || result.history.until !== range.until)
        throw new Error("This server doesn’t support older history.");
      const entries = new Map(older.value.map((entry) => [entry.id, entry]));
      for (const entry of result.entries) if (entry.end !== null) entries.set(entry.id, entry);
      older.value = [...entries.values()];
      oldest.value = range.from;
      pages.value++;
      more.value = result.history.hasEarlier;
    } catch {
      if (alive.value) failure.value = "Couldn’t load earlier days. Try again.";
    } finally {
      if (alive.value) loading.value = false;
    }
  }

  function jump(start: number, initial = false) {
    const area = list.value;
    const section = area?.querySelector<HTMLElement>(`[data-day="${start}"]`);
    if (!area || !section) return;
    const distance = Math.abs(
      days.value.findIndex((day) => day.start === start) - days.value.findIndex((day) => day.start === current.value)
    );
    const motion = !initial && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (motion && distance > 1)
      area.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 175, easing: "ease-out" });
    const smooth = motion && distance === 1;
    area.scrollTo({ top: section.offsetTop, behavior: smooth ? "smooth" : "instant" });
    if (!smooth) selected.value = start;
  }
  const initialized = useSignal(false);
  useVisibleTask$(
    ({ track }) => {
      const start = track(today);
      if (!initialized.value) {
        initialized.value = true;
        jump(start, true);
      }
    },
    { strategy: "document-ready" }
  );

  return (
    <Fragment key="history">
      <div
        class="weekly-strip"
        role="group"
        aria-label="Recent days"
        onKeyDown$={sync$((event: KeyboardEvent, strip: HTMLDivElement) => {
          if (event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof HTMLButtonElement)) return;
          const buttons = Array.from(strip.querySelectorAll("button"));
          const current = buttons.indexOf(event.target);
          let next;
          if (event.key === "ArrowLeft") next = buttons.at(current - 1);
          else if (event.key === "ArrowRight") next = buttons[(current + 1) % buttons.length];
          else if (event.key === "Home") next = buttons[0];
          else if (event.key === "End") next = buttons.at(-1);
          else return;
          event.preventDefault();
          next?.focus();
          next?.click();
        })}
      >
        {stripDays(days.value, current.value).map((day) => (
          <button
            key={day.start}
            aria-pressed={day.start === current.value}
            aria-label={`${day.today ? "Today, " : ""}${weekday.format(day.start * 1000)}, ${dateLabel.format(day.start * 1000)}, ${duration(day.seconds)}`}
            tabIndex={day.start === current.value ? 0 : -1}
            aria-controls={`day-${day.start}`}
            onClick$={() => jump(day.start)}
          >
            <span>{weekday.format(day.start * 1000).slice(0, 3)}</span>
            <b>{new Date(day.start * 1000).getDate()}</b>
            <span>{hoursMinutes(day.seconds)}</span>
          </button>
        ))}
      </div>
      <div
        class="weekly-days"
        role="region"
        aria-label="Entries by date"
        tabIndex={0}
        ref={list}
        onScroll$={(_, area) => {
          const sections = Array.from(area.querySelectorAll<HTMLElement>("[data-day]"));
          const top = sections.findLast((section) => section.offsetTop <= area.scrollTop + 16);
          if (top) selected.value = Number(top.dataset.day);
          if (!failure.value && area.scrollTop + area.clientHeight >= area.scrollHeight - 72) void loadOlder();
        }}
      >
        {days.value.toReversed().map((day, index, reversed) => (
          <div class="weekly-day" key={day.start}>
            <section data-day={day.start} id={`day-${day.start}`}>
              <h2>
                <span>
                  {day.today ? "Today" : day.end === today.value ? "Yesterday" : weekday.format(day.start * 1000)}
                  <small>{dateLabel.format(day.start * 1000)}</small>
                </span>
                <b>{duration(day.seconds)}</b>
              </h2>
              {!day.groups.length && <p>No entries on this day</p>}
              {day.groups.map((group) => {
                const { entry } = group.parts[0];
                return (
                  <SessionRow
                    key={entry.id}
                    group={group}
                    dayEnd={day.end}
                    project={projects.get(entry.project)}
                    active={active}
                    send={props.send}
                  />
                );
              })}
            </section>
            {index === reversed.length - 1 && (
              <div class="weekly-more">
                {failure.value && <small role="status">{failure.value}</small>}
                {more.value ? (
                  <button disabled={loading.value} onClick$={loadOlder}>
                    {loading.value ? "Loading earlier days…" : failure.value ? "Retry" : "Load earlier days"}
                  </button>
                ) : (
                  <small>
                    {!props.data.history
                      ? "Older history needs an updated server."
                      : !props.data.history.canReadEarlier
                        ? "Disconnect and reconnect to browse earlier history."
                        : "No earlier entries"}
                  </small>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </Fragment>
  );
});

export const Weekly = component$(({ data, send, loadOlder$, server, disconnect$, mode, change$, error }: Props) => (
  <main class="weekly">
    <header>
      {logo()}
      {error ? <small role="alert">{error}</small> : <small>{data.workspace}</small>}
    </header>
    <Timer key="timer" data={data} send={send} />
    <History key="history" data={data} send={send} loadOlder$={loadOlder$} />
    <footer>
      <a href={server} target="_blank" rel="noreferrer">
        Open workspace <Icon icon={ArrowSquareOut} size={14} />
      </a>
      <Appearance mode={mode} change$={change$} />
      <button aria-label="Disconnect" onClick$={disconnect$}>
        Disconnect
      </button>
    </footer>
  </main>
));
