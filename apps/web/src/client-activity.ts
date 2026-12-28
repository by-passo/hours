import { chartPeriods, commonSchedule, periodOf } from "../../../packages/billing/calendar.ts";
import { estimateWork } from "../../../packages/billing/index.ts";
import type { Client, Currency, Entry, Project, Workspace } from "../../../packages/contracts/index.ts";
import { isIssuedInvoice, workByClient } from "./invoice-overview.ts";
import { periodUnit } from "./period-labels.ts";
import { clientCatalog } from "./perspective.ts";

export type ClientRow = {
  client: Client;
  projects: Project[];
  entries: Entry[];
  bills: { issued: string; total: number; historical: boolean }[];
  balance?: { currency: Currency; unbilled: number; outstanding: number; label: string };
};

// Group once per workspace refresh. Changing a chart only needs that client's records.
export function clientRows(w: Workspace, at: number) {
  const rows = new Map<string, ClientRow>();
  for (const client of w.clients) rows.set(client.id, { client, projects: [], entries: [], bills: [] });
  const byProject = new Map<string, ClientRow>();
  for (const project of w.projects) {
    const row = project.client && rows.get(project.client);
    if (!row) continue;
    row.projects.push(project);
    byProject.set(project.id, row);
  }
  for (const entry of w.entries) byProject.get(entry.project)?.entries.push(entry);

  const work = workByClient(w);
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: w.issuer.zone });
  const today = date.format(at * 1000);
  for (const [id, row] of rows) {
    const { currency } = row.client;
    if (!currency) continue;
    const schedule = commonSchedule(row.projects.filter((p) => p.rates.length));
    const from = schedule && periodOf(today, schedule).from;
    const sessions = work.get(id) ?? [];
    const { amount: unbilled } = estimateWork(
      from ? sessions.filter(({ entry }) => date.format(entry.start * 1000) >= from) : sessions
    );
    const label = schedule ? `Unbilled this ${periodUnit(schedule.cycle)}` : "Unbilled · all time";
    row.balance = { currency, unbilled, outstanding: 0, label };
  }

  // Use the invoice dashboard's matching and status rules. Imported history
  // contributes to the activity chart but never to the outstanding balance.
  const { historicalClient } = clientCatalog(w);
  for (const invoice of [...w.invoices, ...(w.clockify?.invoices ?? [])]) {
    if (!isIssuedInvoice(invoice)) continue;
    const historical = "kind" in invoice;
    const id = historical ? historicalClient(invoice.client, invoice.currency) : invoice.client;
    const row = id && rows.get(id);
    if (!row || row.balance?.currency !== invoice.currency) continue;
    if (invoice.issued <= today) row.bills.push({ issued: invoice.issued, total: invoice.total, historical });
    if (!historical) row.balance.outstanding += invoice.balance;
  }
  return [...rows.values()];
}

export function clientActivity({ projects, entries, bills }: ClientRow, at: number, zone: string, offset = 0) {
  const schedule = commonSchedule(projects);
  const periods = chartPeriods(at, zone, schedule, offset).map((period) => ({
    ...period,
    tracked: 0,
    billed: 0,
    historical: 0
  }));
  let hasEarlier = false;
  // The tracking view splits elapsed time at local boundaries for display only.
  // An invoice always belongs in full to its issue period, even after payments.
  for (const { start, end } of entries) {
    if (start < periods[0].start) hasEarlier = true;
    const stop = Math.min(end ?? at, at);
    if (stop <= periods[0].start) continue;
    for (const p of periods) p.tracked += Math.max(0, Math.min(stop, p.end) - Math.max(start, p.start));
  }
  for (const { issued, total, historical } of bills) {
    if (issued < periods[0].from) hasEarlier = true;
    const period = periods.find((p) => p.from <= issued && issued <= p.through);
    if (!period) continue;
    period.billed += total;
    if (historical) period.historical += total;
  }
  return { periods, cycle: schedule?.cycle ?? "weekly", hasEarlier };
}
