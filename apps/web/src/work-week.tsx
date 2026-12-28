import { lineAmount } from "../../../packages/billing/index.ts";
import {
  find,
  hasCurrency,
  type Client,
  type Entry,
  type Project,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { duration, taskText } from "../../../packages/tracking/index.ts";
import { ProjectChip } from "../../../packages/ui/primitives.tsx";

export type Part = {
  entry: Entry;
  project: Project;
  rate: Project["rates"][number] | null;
  client: Client | null;
  start: number;
  end: number;
  seconds: number;
};
export type Day = { start: number; end: number; seconds: number; parts: Part[] };

export function midnight(seconds: number, offset = 0) {
  const date = new Date(seconds * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime() / 1000;
}

export function workWeek(
  w: Workspace,
  selected: number,
  at: number,
  filter: { completedOnly?: boolean; client?: string | null; project?: string } = {}
) {
  // Advance local dates independently: a week is not always 168 hours. Only
  // display slices are clipped; editing and resuming use the original entry.
  const monday = midnight(selected, -((new Date(selected * 1000).getDay() + 6) % 7));
  const days: Day[] = Array.from({ length: 7 }, (_, index) => ({
    start: midnight(monday, index),
    end: midnight(monday, index + 1),
    parts: [],
    seconds: 0
  }));
  for (const entry of w.entries) {
    if (filter.completedOnly && entry.end === null) continue;
    const stop = entry.end ?? at;
    if (entry.start >= days[6].end || stop < monday) continue;
    const project = find(w.projects, entry.project);
    if (filter.client !== undefined && project.client !== filter.client) continue;
    if (filter.project && project.id !== filter.project) continue;
    const client = project.client ? find(w.clients, project.client) : null;
    const rate = entry.rate ? find(project.rates, entry.rate) : null;
    for (const day of days) {
      const start = Math.max(day.start, entry.start);
      const end = Math.min(day.end, stop);
      const live = entry.end === null && at >= day.start && at < day.end;
      if (start > end || (start === end && !live)) continue;
      const seconds = end - start;
      day.parts.push({ entry, project, rate, client, start, end, seconds });
      day.seconds += seconds;
    }
  }
  for (const day of days) day.parts.sort((a, b) => b.start - a.start);
  return { days, seconds: days.reduce((total, day) => total + day.seconds, 0) };
}

export function dayGroups(parts: Part[]) {
  const groups = new Map<string, Part[]>();
  for (const part of parts) {
    const { id, rate, project, billable, invoice, end } = part.entry;
    const title = taskText(part.entry);
    const key =
      title && title !== "Untitled entry" && end !== null
        ? JSON.stringify([title, project, rate, billable, invoice])
        : id;
    const group = groups.get(key) ?? [];
    group.push(part);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

// Use wall time for placement on one shared axis, never to calculate duration.
const hourHeight = 59.1;
const wallHour = (s: number) => {
  const date = new Date(s * 1000);
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
};

export function calendarLayout(days: Day[]) {
  let first = 8;
  let last = 17;
  const columns = days.map((day) => {
    const blocks = day.parts.map((part) => {
      const start = wallHour(part.start);
      const stop = part.end === day.end ? 24 : wallHour(part.end);
      const height = Math.max(22, (stop - start) * hourHeight - 2);
      const top = Math.min(start * hourHeight, 24 * hourHeight - height);
      first = Math.min(first, Math.floor(start));
      last = Math.max(last, Math.ceil((top + height) / hourHeight));
      return { part, top, height, lane: 0, lanes: 1 };
    });
    // Short switches have a minimum hit area. Place intersecting buttons side
    // by side instead of allowing the most recent one to cover its neighbors.
    blocks.sort((a, b) => a.top - b.top || a.part.start - b.part.start);
    for (let i = 0; i < blocks.length;) {
      let end = blocks[i].top + blocks[i].height;
      let j = i + 1;
      while (j < blocks.length && blocks[j].top < end) {
        end = Math.max(end, blocks[j].top + blocks[j].height);
        j++;
      }
      for (let k = i; k < j; k++) {
        blocks[k].lane = k - i;
        blocks[k].lanes = j - i;
      }
      i = j;
    }
    return blocks;
  });
  for (const blocks of columns) for (const block of blocks) block.top -= first * hourHeight;
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  return { hours, columns, hourHeight };
}

export function reportTotals(clients: Client[], days: Day[]) {
  const billable = new Map<string, number>();
  const parts = days.flatMap((day) => day.parts);
  const unbilled = clients.filter(hasCurrency).map((client) => {
    // An estimate is not an invoice. Sum this week's seconds at each price
    // within a client before rounding, even across projects and rate labels.
    const prices = new Map<number, { total: number; available: number }>();
    for (const { entry, rate, seconds, project } of parts) {
      if (project.client !== client.id || !entry.billable || entry.end === null || !rate) continue;
      const group = prices.get(rate.price) ?? { total: 0, available: 0 };
      group.total += seconds;
      if (!entry.invoice) group.available += seconds;
      prices.set(rate.price, group);
    }
    let value = 0;
    let amount = 0;
    let seconds = 0;
    for (const [price, group] of prices) {
      value += lineAmount(group.total, price);
      seconds += group.available;
      amount += lineAmount(group.available, price);
    }
    billable.set(client.currency, (billable.get(client.currency) ?? 0) + value);
    return { client, seconds, amount };
  });
  return { billable, unbilled };
}

export const weekday = (s: number) => new Date(s * 1000).toLocaleDateString("en-US", { weekday: "long" });
export const dateLabel = (s: number) =>
  new Date(s * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const hoursMinutes = (s: number) => `${Math.floor(s / 3600)}:${duration(s).slice(-5, -3)}`;

type WeekProps = { w: Workspace; days: Day[]; projects?: Project[]; select$: (start: number) => void };
export function WeekMatrix({ w, days, projects = w.projects, select$ }: WeekProps) {
  const exact = (seconds: number) => (seconds % 60 ? duration(seconds) : hoursMinutes(seconds));
  const totals = (values: number[]) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    return (
      <>
        {values.map((value, i) => (
          <td key={i}>{value ? exact(value) : "–"}</td>
        ))}
        <td>
          <strong>{exact(total)}</strong>
        </td>
      </>
    );
  };
  return (
    <div class="work-scroll work-week" role="region" aria-label="Weekly project hours" tabIndex={0}>
      <table class="work-matrix">
        <thead>
          <tr>
            <th scope="col">Project</th>
            {days.map(({ start }) => (
              <th scope="col" key={start}>
                <button aria-label={`View ${dateLabel(start)}`} onClick$={() => select$(start)}>
                  {weekday(start).slice(0, 3)} {new Date(start * 1000).getDate()}
                </button>
              </th>
            ))}
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((project) => (
            <tr key={project.id}>
              <th scope="row">
                <ProjectChip project={project} />
                <small>{project.client ? find(w.clients, project.client).name : "Personal"}</small>
              </th>
              {totals(
                days.map(({ parts }) =>
                  parts.reduce((s, part) => s + (part.entry.project === project.id ? part.seconds : 0), 0)
                )
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Week total</th>
            {totals(days.map((day) => day.seconds))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
