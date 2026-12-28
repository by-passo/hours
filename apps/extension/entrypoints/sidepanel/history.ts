import type { Entry } from "../../../../packages/contracts/index.ts";
import type { HistoryRange } from "../../../../packages/contracts/extension.ts";
import { taskText } from "../../../../packages/tracking/index.ts";

export type SessionGroup = {
  parts: { entry: Entry; start: number; end: number }[];
  seconds: number;
};

// Local calendar arithmetic, not fixed 24-hour steps: DST days can differ.
function midnight(at: number, offset: number) {
  const date = new Date(at * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime() / 1000;
}

export function historyRange(at: number, before?: number): HistoryRange {
  return before === undefined
    ? { from: midnight(at, -6), until: midnight(at, 1) }
    : { from: midnight(before, -7), until: before };
}

export function popupDays(entries: Entry[], at: number, oldest: number) {
  const today = new Date(at * 1000);
  const first = new Date(oldest * 1000);
  const civil = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const length = Math.max(1, Math.round((civil(today) - civil(first)) / 86_400_000) + 1);
  const days = Array.from({ length }, (_, index) => ({
    start: midnight(at, index - length + 1),
    end: midnight(at, index - length + 2),
    today: index === length - 1,
    seconds: 0,
    groups: new Map<string, SessionGroup>()
  }));
  for (const entry of entries.toSorted((a, b) => b.start - a.start)) {
    let low = 0;
    let high = days.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (days[middle].end <= entry.start) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < days.length && days[index].start <= (entry.end ?? at); index++) {
      const day = days[index];
      const from = Math.max(day.start, entry.start);
      const to = Math.min(day.end, entry.end ?? at);
      if (to < from || (to === from && !(day.today && entry.end === null))) continue;

      // Only display intervals are clipped; resume keeps the original work.
      const title = taskText(entry);
      const key =
        title && title !== "Untitled entry" && entry.end !== null
          ? JSON.stringify([title, entry.project, entry.rate, entry.billable])
          : entry.id;
      const group = day.groups.get(key) ?? { parts: [], seconds: 0 };
      group.parts.push({ entry, start: from, end: to });
      group.seconds += to - from;
      day.groups.set(key, group);
      day.seconds += to - from;
    }
  }
  return days.map((day) => ({ ...day, groups: Array.from(day.groups.values()) }));
}

export function stripDays<T extends { start: number }>(days: T[], selected: number) {
  if (days.length <= 7) return days;
  const index = Math.max(
    0,
    days.findIndex((day) => day.start === selected)
  );
  const end = Math.min(days.length - 2, Math.max(5, index + 5));
  return [...days.slice(end - 5, end + 1), days.at(-1)!];
}
