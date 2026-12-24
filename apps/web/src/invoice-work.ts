import type { Entry, Invoice, Workspace } from "../../../packages/contracts/index.ts";
import { periodOf, type Period, type Schedule } from "../../../packages/billing/calendar.ts";
import { estimateWork } from "../../../packages/billing/index.ts";
import { workByClient } from "./invoice-overview.ts";
import { relativePeriod } from "./period-labels.ts";

export type WorkRow = {
  entry: Entry;
  name: string;
  task: string;
  price: number;
  day: string;
  endDay: string;
  original?: number;
};

export function available(w: Workspace, client: string, draft?: Invoice) {
  const archive = new Map(w.clockify?.time.map((r) => [r.id, r]));
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: w.issuer.zone });
  const rows: WorkRow[] = [];
  for (const { entry, project, price } of workByClient(w, draft?.id).get(client) ?? []) {
    const source = archive.get(entry.id);
    rows.push({
      entry,
      name: project.name,
      task: source?.task?.trim() ?? "",
      original: source?.amount,
      price,
      day: date.format(entry.start * 1000),
      endDay: date.format((entry.end! - 1) * 1000)
    });
  }
  return rows.sort((a, b) => a.entry.start - b.entry.start);
}

export function groupTasks(rows: WorkRow[]) {
  const groups = new Map<string, WorkRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.entry.project, row.task, row.entry.memo.trim()]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, sessions]) => ({ key, sessions, ...estimateWork(sessions) })).sort(
    (a, b) => b.seconds - a.seconds || b.amount - a.amount
  );
}

function toDate(period: Period, today: string) {
  return { from: period.from, through: period.through > today ? today : period.through };
}

// Never open on an empty cycle when there is older work available to bill.
export function startingRange(rows: WorkRow[], today: string, schedule?: Schedule) {
  const last = rows.at(-1);
  if (schedule) return toDate(periodOf(last?.day ?? today, schedule), today);
  return { from: rows[0]?.day ?? today, through: last?.endDay ?? today };
}

export function invoicePeriods(schedule: Schedule, today: string, first: string, rows: WorkRow[]) {
  const periods = [];
  // The sorted rows are consumed once, including whole cross-midnight sessions.
  let i = rows.length - 1;
  for (let n = 0; ; n++) {
    const full = periodOf(today, schedule, -n);
    const { from, through } = toDate(full, today);
    const label = relativePeriod(from, schedule.cycle, n);
    const days = Array<number>(1 + (Date.parse(full.through) - Date.parse(from)) / 86400000).fill(0);
    let seconds = 0;
    let count = 0;
    while (i >= 0 && rows[i].day >= from) {
      const { entry, day } = rows[i--];
      if (day > through) continue;
      const elapsed = entry.end! - entry.start;
      days[(Date.parse(day) - Date.parse(from)) / 86400000] += elapsed;
      seconds += elapsed;
      count++;
    }
    periods.push({ from, through, label, days, seconds, count });
    if (n >= 1 && from <= first) break;
  }
  return periods;
}
