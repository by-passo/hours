import { find, type Invoice, type Workspace } from "../contracts/index.ts";
import { chartPeriods, commonSchedule, projectSchedule, type Schedule } from "./calendar.ts";
import { documentLines, lineCaption } from "./presentation.ts";
import { visiblePayments } from "./instructions.ts";
import { lineAmount } from "./index.ts";

export const progressScope = "project_progress";
export type PortalSource = Pick<Workspace, "issuer" | "clients" | "projects" | "invoices"> & {
  entries: Omit<Workspace["entries"][number], "memo">[];
};

// The owner preview and the grant endpoint share this projection. Keep an
// allowlist even for nested records: invoice lines contain reservation IDs.
function publishedInvoice(i: Invoice) {
  const { paymentLinks, instructionIndex } = visiblePayments(i);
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
    instructionLanguage: i.instructionLanguage,
    order: i.order,
    summary: i.display && i.display.mode !== "single" ? i.description : undefined,
    paymentLinks: paymentLinks?.map(({ kind, provider, url, color, icon, template }) => ({
      kind,
      provider,
      url,
      color,
      icon,
      template
    })),
    instructionIndex,
    lines: documentLines(i),
    receipts: i.receipts.map(({ date, amount }) => ({ date, amount }))
  };
}

type PublicTask = { description: string; invoice: string; period: number; seconds: number };

function projectProgress(w: PortalSource, client: string, issued: Invoice[], at: number) {
  const scoped = w.projects.filter((p) => p.client === client);
  const shared = commonSchedule(scoped);
  const periods = chartPeriods(at, w.issuer.zone, shared);
  const bills = new Map(issued.map((i) => [i.id, i]));
  function series(calendar: typeof periods, cycle: Schedule["cycle"]) {
    const hours = calendar.map(() => 0);
    const tasks = new Map<string, PublicTask>();
    return {
      add(start: number, end: number, invoice?: string, description?: string) {
        // Index -1 retains older work for the unfiltered Tasks view.
        for (let period = -1; period < calendar.length; period++) {
          const from = period < 0 ? start : Math.max(start, calendar[period].start);
          const through = period < 0 ? calendar[0].start : calendar[period].end;
          const seconds = Math.min(end, through) - from;
          if (seconds <= 0) continue;
          if (period >= 0) hours[period] += seconds;
          if (!invoice || !description) continue;
          const key = JSON.stringify([invoice, description, period]);
          const task = tasks.get(key) ?? { description, invoice, period, seconds: 0 };
          task.seconds += seconds;
          tasks.set(key, task);
        }
      },
      snapshot: () => ({
        cycle,
        periods: calendar.map(({ from, through }) => ({ from, through })),
        hours,
        tasks: [...tasks.values()]
      })
    };
  }
  const groups = new Map(
    scoped.map((project) => {
      const schedule = projectSchedule(project);
      // A mixed overview needs one common axis. Project drill-down restores
      // the project's own boundaries, never sums unrelated calendar buckets.
      const overview = series(periods, shared?.cycle ?? "weekly");
      const detail =
        !shared && schedule && schedule.cycle !== "weekly"
          ? series(chartPeriods(at, w.issuer.zone, schedule), schedule.cycle)
          : undefined;
      return [project.id, { project, overview, detail, unbilled: new Map<number, number>(), running: false }];
    })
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
    const caption = invoice?.display?.rows.find((row) => row.id === entry.id)?.label;
    const description = invoice && lineCaption(invoice, line?.description, caption);
    group.overview.add(entry.start, end, invoice?.number, description);
    group.detail?.add(entry.start, end, invoice?.number, description);
  }
  const projects = Array.from(groups.values(), ({ project, overview, detail, unbilled, running }) => {
    const estimate = { seconds: 0, amount: 0, running };
    for (const [price, seconds] of unbilled) {
      estimate.seconds += seconds;
      estimate.amount += lineAmount(seconds, price);
    }
    return { name: project.name, color: project.color, estimate, ...overview.snapshot(), detail: detail?.snapshot() };
  });
  return { projects };
}

export function portalData(w: PortalSource, client: string, at: number, shareProgress: boolean) {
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
