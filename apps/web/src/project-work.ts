import { lineAmount } from "../../../packages/billing/index.ts";
import { find, type Entry, type Invoice, type Project } from "../../../packages/contracts/index.ts";

export type Cycle = NonNullable<Project["cycle"]>;
export const cycleLabels = {
  weekly: "Weekly · Mon",
  fortnightly: "Every 14 days",
  monthly: "Monthly · 1st",
  off: "Off · Manual"
} satisfies Record<Cycle, string>;

export function projectCycle(project: Project): Cycle {
  if (!project.client) return "off";
  return project.cycle ?? (project.rates.length ? "weekly" : "off");
}

// `today` is already an issuer-local calendar date. Do calendar arithmetic
// without reinterpreting midnight in the viewer's time zone.
export function nextReview(today: string, cycle: Cycle, anchor?: string) {
  if (cycle === "off") return;
  const date = new Date(today);
  if (cycle === "monthly") date.setUTCMonth(date.getUTCMonth() + 1, 1);
  else if (cycle === "weekly") date.setUTCDate(date.getUTCDate() + 7 - ((date.getUTCDay() + 6) % 7));
  else {
    if (!anchor) return;
    const first = Date.parse(anchor);
    const period = 14 * 86_400_000;
    const cycles = Math.max(0, Math.floor((date.getTime() - first) / period) + 1);
    date.setTime(first + cycles * period);
  }
  return date.toISOString().slice(0, 10);
}

export type WeekRow = { entry: Entry; start: number; seconds: number };

function addTime(prices: Map<number, number>, project: Project, { entry, seconds }: WeekRow) {
  if (entry.end === null || !entry.billable || !entry.rate) return;
  const { price } = find(project.rates, entry.rate);
  prices.set(price, (prices.get(price) ?? 0) + seconds);
}

function value(prices: Map<number, number>) {
  let amount = 0;
  for (const [price, seconds] of prices) amount += lineAmount(seconds, price);
  return amount;
}

export function projectGroups(project: Project, rows: WeekRow[], team: boolean) {
  // Memos are display groups, not persistent tasks. Keep every session ID.
  const groups = new Map<string, WeekRow[]>();
  for (const row of rows) {
    const title = team ? "Workspace owner" : row.entry.memo.trim();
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

export function projectWork(project: Project, entries: Entry[], at: number, offset = 0, invoices: Invoice[] = []) {
  // Local Mondays, not multiples of 168 hours: the clock can change midweek.
  const monday = (week: number) => {
    const d = new Date(at * 1000);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + week * 7);
    return d.setHours(0, 0, 0, 0) / 1000;
  };
  const weeks = Array.from({ length: 5 }, (_, i) => ({
    start: monday(offset + i - 4),
    end: monday(offset + i - 3),
    spent: 0,
    cumulativeTime: 0,
    cumulativeValue: 0,
    rows: [] as WeekRow[]
  }));
  let spent = 0;
  let billable = 0;
  let earlier = 0;
  const cumulative = new Map<number, number>();
  const available = new Map<number, number>();
  const reserved = new Map<string, WeekRow[]>();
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
    if (entry.start < weeks[0].start) {
      const seconds = Math.max(0, Math.min(end, weeks[0].start) - entry.start);
      earlier += seconds;
      addTime(cumulative, project, { ...row, seconds });
    }
    for (const week of weeks) {
      const start = Math.max(week.start, entry.start);
      const seconds = Math.min(week.end, end) - start;
      if (seconds <= 0) continue;
      week.spent += seconds;
      week.rows.push({ entry, start, seconds });
    }
  }
  // Carry the original seconds across week and page boundaries. Adding up
  // rounded weekly amounts can lose or invent cents.
  let cumulativeTime = earlier;
  for (const week of weeks) {
    week.rows.sort((a, b) => b.start - a.start);
    for (const row of week.rows) addTime(cumulative, project, row);
    cumulativeTime += week.spent;
    week.cumulativeTime = cumulativeTime;
    week.cumulativeValue = value(cumulative);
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
  return { weeks, hasEarlier: earlier > 0, spent, billable, unbilled: value(available), bills };
}

export type ProjectWork = ReturnType<typeof projectWork>;
export type ProjectWeek = ProjectWork["weeks"][number];

export function issuesInWeek(bills: ProjectWork["bills"], week: ProjectWeek) {
  const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("sv-SE");
  const start = day(week.start);
  const end = day(week.end);
  const through = bills
    .filter(({ invoice }) => invoice.issued && invoice.issued < end)
    .sort((a, b) => b.invoice.issued!.localeCompare(a.invoice.issued!));
  const matched = through.filter(({ invoice }) => invoice.issued! >= start);
  return matched.length ? { bills: matched, prior: false } : { bills: through.slice(0, 1), prior: !!through.length };
}
