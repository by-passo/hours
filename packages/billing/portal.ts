import { find, type Invoice, type Workspace } from "../contracts/index.ts";
import { recentWeeks } from "./calendar.ts";
import { lineAmount } from "./index.ts";

export const progressScope = "project_progress";

// The owner preview and the grant endpoint share this projection. Keep an
// allowlist even for nested records: invoice lines contain reservation IDs.
function publishedInvoice(i: Invoice) {
  return {
    id: i.id,
    number: i.number!,
    issued: i.issued!,
    due: i.due,
    issuer: i.issuer,
    issuerDetails: i.issuerDetails,
    recipient: i.recipient,
    address: i.address,
    from: i.from,
    through: i.through,
    note: i.note,
    description: i.description,
    currency: i.currency,
    total: i.total,
    balance: i.balance,
    instructions: i.instructions,
    lines: i.lines.map(({ price, seconds, amount, description }) => ({
      price,
      seconds,
      amount,
      description: description ?? i.description
    })),
    receipts: i.receipts.map(({ date, amount }) => ({ date, amount }))
  };
}

type PublicTask = { description: string; invoice: string; week: number; seconds: number };

function projectProgress(w: Workspace, client: string, issued: Invoice[], at: number) {
  const { weeks, boundaries } = recentWeeks(at, w.issuer.zone);
  const bills = new Map(issued.map((i) => [i.id, i]));
  const groups = new Map(
    w.projects
      .filter((p) => p.client === client)
      .map((project) => [
        project.id,
        {
          project,
          hours: weeks.map(() => 0),
          unbilled: new Map<number, number>(),
          running: false,
          tasks: new Map<string, PublicTask>()
        }
      ])
  );
  for (const entry of w.entries) {
    const group = groups.get(entry.project);
    if (!group || !entry.billable || !entry.rate) continue;
    const invoice = entry.invoice ? bills.get(entry.invoice) : undefined;
    if (entry.invoice && !invoice) continue; // Drafts are private even in totals.
    const end = Math.min(entry.end ?? at, at);
    if (end <= entry.start) continue;
    if (!invoice) {
      const { price } = find(group.project.rates, entry.rate);
      group.unbilled.set(price, (group.unbilled.get(price) ?? 0) + end - entry.start);
      if (entry.end === null) group.running = true;
    }
    const line = invoice?.lines.find((l) => l.entryIds?.includes(entry.id));
    // Index -1 collects earlier work for the unfiltered task view only.
    for (let week = -1; week < weeks.length; week++) {
      const start = week < 0 ? entry.start : Math.max(entry.start, boundaries[week]);
      const seconds = Math.min(end, boundaries[week + 1]) - start;
      if (seconds <= 0) continue;
      if (week >= 0) group.hours[week] += seconds;
      if (!invoice?.number) continue;
      const description = line?.description ?? invoice.description;
      const key = JSON.stringify([invoice.number, description, week]);
      const task = group.tasks.get(key) ?? { description, invoice: invoice.number, week, seconds: 0 };
      task.seconds += seconds;
      group.tasks.set(key, task);
    }
  }
  const projects = Array.from(groups.values(), ({ project, hours, unbilled, running, tasks }) => {
    const estimate = { seconds: 0, amount: 0, running };
    for (const [price, seconds] of unbilled) {
      estimate.seconds += seconds;
      estimate.amount += lineAmount(seconds, price);
    }
    return { name: project.name, color: project.color, hours, estimate, tasks: [...tasks.values()] };
  });
  return { weeks, projects };
}

export function portalData(w: Workspace, client: string, at: number, shareProgress: boolean) {
  const { name, currency } = find(w.clients, client);
  const issued = w.invoices.filter((i) => i.number && i.issued && i.client === client && i.currency === currency);
  return {
    issuer: w.issuer.name,
    client,
    name,
    currency,
    invoices: issued.map(publishedInvoice),
    progress: shareProgress ? projectProgress(w, client, issued, at) : undefined
  };
}
export type PortalData = ReturnType<typeof portalData>;
export type PublishedInvoice = PortalData["invoices"][number];
