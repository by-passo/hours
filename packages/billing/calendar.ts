import type { Project } from "../contracts/index.ts";

export type Cycle = NonNullable<Project["cycle"]>;
export type Schedule = { cycle: "weekly" } | { cycle: "monthly" } | { cycle: "fortnightly"; anchor: string };
export type Period = { from: string; through: string };

export function defaultCycle(priced: boolean) {
  return priced ? "weekly" : "off";
}

export function projectCycle(project: Project): Cycle {
  if (!project.client) return "off";
  return project.cycle ?? defaultCycle(!!project.rates.length);
}

export function projectSchedule(project: Project): Schedule | undefined {
  const cycle = projectCycle(project);
  if (cycle === "off") return;
  if (cycle === "fortnightly") {
    if (!project.cycleAnchor) return;
    return { cycle, anchor: project.cycleAnchor };
  }
  return { cycle };
}

// Never apply the first project's dates to a client with different schedules.
export function commonSchedule(projects: Project[]) {
  const first = projects[0] && projectSchedule(projects[0]);
  if (!first) return;
  for (const project of projects) {
    const next = projectSchedule(project);
    if (next?.cycle !== first.cycle) return;
    if (
      first.cycle === "fortnightly" &&
      next.cycle === "fortnightly" &&
      periodOf(next.anchor, first).from !== next.anchor
    )
      return;
  }
  return first;
}

// Date-only arithmetic. A calendar day in the issuer's zone need not be 24 hours.
export function shift(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekOf(day: string) {
  const monday = shift(day, -((new Date(day).getUTCDay() + 6) % 7));
  return { from: monday, through: shift(monday, 6) };
}

export function periodOf(day: string, schedule: Schedule, offset = 0): Period {
  if (schedule.cycle === "weekly") return weekOf(shift(day, 7 * offset));
  if (schedule.cycle === "monthly") {
    const date = new Date(day);
    date.setUTCMonth(date.getUTCMonth() + offset, 1);
    const from = date.toISOString().slice(0, 10);
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return { from, through: date.toISOString().slice(0, 10) };
  }
  // A review opens the next fortnight. Extend its phase backwards so
  // historical imports also line up with the project's first review.
  const index = Math.floor((Date.parse(day) - Date.parse(schedule.anchor)) / (14 * 86_400_000));
  const from = shift(schedule.anchor, 14 * (index + offset));
  return { from, through: shift(from, 13) };
}

export function nextReview(today: string, schedule?: Schedule) {
  if (!schedule) return;
  if (schedule.cycle === "fortnightly" && schedule.anchor > today) return schedule.anchor;
  return periodOf(today, schedule, 1).from;
}

function firstSecond(day: string, date: Intl.DateTimeFormat) {
  // Find the first second of each local date independently. This also
  // handles a midnight that was skipped or repeated by an offset change.
  const utc = Date.parse(day) / 1000;
  let low = utc - 86400;
  let high = utc + 86400;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (date.format(mid * 1000) < day) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function weekStart(at: number, timeZone: string) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone });
  return firstSecond(weekOf(date.format(at * 1000)).from, date);
}

// Manual projects still have a weekly tracking chart, not a billing schedule.
export function chartPeriods(at: number, timeZone: string, schedule: Schedule = { cycle: "weekly" }, offset = 0) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone });
  const today = date.format(at * 1000);
  const periods = Array.from({ length: 5 }, (_, index) => periodOf(today, schedule, offset + index - 4));
  const boundaries = [...periods.map((p) => p.from), shift(periods.at(-1)!.through, 1)].map((day) =>
    firstSecond(day, date)
  );
  return periods.map((p, i) => ({ ...p, start: boundaries[i], end: boundaries[i + 1] }));
}
