import { lineAmount } from "../../../packages/billing/index.ts";
import { chartPeriods, projectSchedule } from "../../../packages/billing/calendar.ts";
import { find, type Entry, type Invoice, type Project } from "../../../packages/contracts/index.ts";
import { taskText } from "../../../packages/tracking/index.ts";

type PeriodRow = { entry: Entry; start: number; seconds: number };

function addTime(prices: Map<number, number>, project: Project, { entry, seconds }: PeriodRow) {
  if (entry.end === null || !entry.billable || !entry.rate) return;
  const { price } = find(project.rates, entry.rate);
  prices.set(price, (prices.get(price) ?? 0) + seconds);
}

function value(prices: Map<number, number>) {
  let amount = 0;
  for (const [price, seconds] of prices) amount += lineAmount(seconds, price);
  return amount;
}

export function projectGroups(project: Project, rows: PeriodRow[], team: boolean) {
  // Group by the task text while keeping every session ID.
  const groups = new Map<string, PeriodRow[]>();
  for (const row of rows) {
    const title = team ? "Workspace owner" : taskText(row.entry);
    const group = groups.get(title) ?? [];
    group.push(row);
    groups.set(title, group);
  }
  return Array.from(groups, ([title, sessions]) => {
    const prices = new Map<number, number>();
    for (const row of sessions) addTime(prices, project, row);
    const seconds = sessions.reduce((sum, row) => sum + row.seconds, 0);
    return { title, sessions, seconds, amount: value(prices) };
  }).sort((a, b) => b.seconds - a.seconds);
}

export function projectWork(
  project: Project,
  entries: Entry[],
  at: number,
  offset = 0,
  invoices: Invoice[] = [],
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone
) {
  const schedule = projectSchedule(project);
  const periods = chartPeriods(at, zone, schedule, offset).map((period) => ({
    ...period,
    spent: 0,
    cumulativeTime: 0,
    cumulativeValue: 0,
    rows: [] as PeriodRow[]
  }));
  let spent = 0;
  let billable = 0;
  let earlier = 0;
  const cumulative = new Map<number, number>();
  const available = new Map<number, number>();
  const reserved = new Map<string, PeriodRow[]>();
  for (const entry of entries) {
    if (entry.project !== project.id) continue;
    const end = entry.end ?? at;
    const elapsed = Math.max(0, end - entry.start);
    spent += elapsed;
    if (entry.billable) billable += elapsed;
    const row = { entry, start: entry.start, seconds: elapsed };
    if (entry.invoice) {
      const rows = reserved.get(entry.invoice) ?? [];
      rows.push(row);
      reserved.set(entry.invoice, rows);
    } else addTime(available, project, row);
    if (entry.start < periods[0].start) {
      const seconds = Math.max(0, Math.min(end, periods[0].start) - entry.start);
      earlier += seconds;
      addTime(cumulative, project, { ...row, seconds });
    }
    for (const period of periods) {
      const start = Math.max(period.start, entry.start);
      const seconds = Math.min(period.end, end) - start;
      if (seconds <= 0) continue;
      period.spent += seconds;
      period.rows.push({ entry, start, seconds });
    }
  }
  // Carry the original seconds across period and page boundaries. Adding up
  // rounded amounts can lose or invent cents.
  let cumulativeTime = earlier;
  for (const period of periods) {
    period.rows.sort((a, b) => b.start - a.start);
    for (const row of period.rows) addTime(cumulative, project, row);
    cumulativeTime += period.spent;
    period.cumulativeTime = cumulativeTime;
    period.cumulativeValue = value(cumulative);
  }

  const bills = invoices.flatMap((invoice) => {
    const rows = reserved.get(invoice.id);
    if (!rows || invoice.client !== project.client) return [];
    // One public line can cover multiple projects. Estimate only this
    // project's share; older invoices grouped solely by historical price.
    const secondsById = new Map(rows.map((row) => [row.entry.id, row.seconds]));
    const prices = new Map<number, number>();
    for (const row of rows) addTime(prices, project, row);
    const amount = invoice.lines.reduce((sum, line) => {
      const seconds = line.entryIds
        ? line.entryIds.reduce((s, id) => s + (secondsById.get(id) ?? 0), 0)
        : (prices.get(line.price) ?? 0);
      return sum + lineAmount(seconds, line.price);
    }, 0);
    return [{ invoice, amount, seconds: rows.reduce((sum, row) => sum + row.seconds, 0) }];
  });
  return { periods, schedule, hasEarlier: earlier > 0, spent, billable, unbilled: value(available), bills };
}

export type ProjectWork = ReturnType<typeof projectWork>;
export type ProjectPeriod = ProjectWork["periods"][number];

export function issuesInPeriod(bills: ProjectWork["bills"], period: ProjectPeriod) {
  const through = bills
    .filter(({ invoice }) => invoice.issued && invoice.issued <= period.through)
    .sort((a, b) => b.invoice.issued!.localeCompare(a.invoice.issued!));
  const matched = through.filter(({ invoice }) => invoice.issued! >= period.from);
  return matched.length ? { bills: matched, prior: false } : { bills: through.slice(0, 1), prior: !!through.length };
}
