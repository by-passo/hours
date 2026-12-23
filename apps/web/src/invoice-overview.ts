import {
  find,
  type ClockifyHistory,
  type Entry,
  type Invoice,
  type Project,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { clientCatalog } from "./perspective.ts";

type OriginalInvoice = ClockifyHistory["invoices"][number];
type ClockifyBill = Pick<OriginalInvoice, "number" | "client" | "currency"> & {
  seconds: number;
  invoice?: OriginalInvoice;
};

// A Detailed report can mention the same invoice on many rows. Until the
// invoice export arrives, only its reference and linked time are known.
export function clockifyBills(history: ClockifyHistory): ClockifyBill[] {
  const key = (client: string, number: string, currency: string) => JSON.stringify([client, number, currency]);
  const references = new Map<string, ClockifyBill>();
  for (const { invoiceNumber: number, client, currency, start, seconds } of history.time) {
    if (!number || start === undefined) continue;
    const id = key(client, number, currency);
    const ref = references.get(id) ?? { number, client, currency, seconds: 0 };
    ref.seconds += seconds;
    references.set(id, ref);
  }
  const bills = history.invoices.map((invoice) => {
    const { client, number, currency } = invoice;
    const id = key(client, number, currency);
    const seconds = references.get(id)?.seconds ?? 0;
    references.delete(id);
    return { client, number, currency, invoice, seconds };
  });
  return [...bills, ...references.values()];
}

type RecordForDisplay = Invoice | OriginalInvoice;
type InvoiceState = "Draft" | "Void" | "Unknown" | "Paid" | "Partial" | "Late" | "Open";

// Clockify supplies an issue date and number even for drafts. Don't count
// unknown source states as issued, or mistake a void's zero balance for payment.
function originalState(i: OriginalInvoice) {
  const status = i.status
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, " ");
  switch (status) {
    case "DRAFT":
      return "Draft";
    case "VOID":
    case "VOIDED":
    case "CANCELED":
    case "CANCELLED":
      return "Void";
    case "SENT":
    case "ISSUED":
    case "OPEN":
    case "UNPAID":
    case "OVERDUE":
    case "LATE":
    case "PAID":
    case "PARTIAL":
    case "PARTIALLY PAID":
      return;
    default:
      return "Unknown";
  }
}

export function invoiceState(i: RecordForDisplay, today: string): InvoiceState {
  if (!i.number || !i.issued) return "Draft";
  const original = "kind" in i && originalState(i);
  if (original) return original;
  if (!i.balance) return "Paid";
  if (i.balance < i.total) return "Partial";
  const overdue = "kind" in i ? /^(late|overdue)$/i.test(i.status) : i.due < today;
  return overdue ? "Late" : "Open";
}

export function draftAction(i: Invoice, clientAddress: string, today: string) {
  if (i.number) return;
  if (!i.address && !clientAddress) return "Add address";
  if (!i.instructions) return "Set payment";
  if (i.due < today) return "Update due date";
}

export type InvoiceFilters = {
  client: string;
  project?: string;
  filter: "all" | "attention" | "open" | "paid";
  search: string;
  page: number;
};
export const allInvoices: InvoiceFilters = { client: "", filter: "all", search: "", page: 0 };

function clientInvoices(w: Workspace, client: string) {
  const { clients, historicalClient } = clientCatalog(w);
  const invoices: RecordForDisplay[] = w.invoices.filter((invoice) => !client || invoice.client === client);
  for (const invoice of w.clockify?.invoices ?? []) {
    const { client: name, currency } = invoice;
    if (!client || historicalClient(name, currency) === client) invoices.push(invoice);
  }
  // Keep unissued drafts within reach, then show a single issue timeline.
  // Never sort the actual workspace records or infer dates from invoice IDs.
  invoices.sort((a, b) => {
    if (!a.issued || !b.issued) return Number(!!a.issued) - Number(!!b.issued);
    return b.issued.localeCompare(a.issued);
  });
  return { clients, invoices };
}

function groupFor(status: InvoiceState) {
  if (status === "Paid") return "paid";
  if (status === "Open" || status === "Partial" || status === "Late") return "open";
}

export function invoiceOverview(w: Workspace, today: string, filters: InvoiceFilters) {
  const { client, project, filter, search } = filters;
  const scoped = clientInvoices(w, client);
  const clients = scoped.clients;
  let unlinked = 0;
  let invoices = scoped.invoices;
  if (project) {
    const byEntry = new Map(w.entries.map((entry) => [entry.id, entry.project]));
    const byInvoice = new Map<string, Set<string>>();
    for (const entry of w.entries) {
      if (!entry.invoice) continue;
      const projects = byInvoice.get(entry.invoice) ?? new Set<string>();
      projects.add(entry.project);
      byInvoice.set(entry.invoice, projects);
    }
    invoices = invoices.filter((invoice) => {
      // A project filter selects whole invoices, never an inferred share.
      // Historical snapshots do not have stable links to workspace projects.
      if ("kind" in invoice) {
        unlinked++;
        return false;
      }
      const linked = new Set(byInvoice.get(invoice.id));
      let missing = false;
      for (const line of invoice.lines)
        for (const id of line.entryIds ?? []) {
          const owner = byEntry.get(id);
          if (owner) linked.add(owner);
          else missing = true;
        }
      if (!linked.has(project) && (!linked.size || missing)) unlinked++;
      return linked.has(project);
    });
  }
  const rows = invoices.map((invoice) => {
    const status = invoiceState(invoice, today);
    const group = groupFor(status);
    if ("kind" in invoice) {
      const { client: name, currency, sourceId, number } = invoice;
      return { key: JSON.stringify([name, currency, number, sourceId]), invoice, name, status, group };
    }
    const customer = find(w.clients, invoice.client);
    return {
      key: invoice.id,
      invoice,
      name: invoice.recipient ?? customer.name,
      status,
      group,
      action: draftAction(invoice, customer.address, today)
    };
  });
  const currencies = new Set(
    rows.filter(({ group, invoice }) => group && invoice.total).map((row) => row.invoice.currency)
  );
  for (const row of rows) currencies.add(row.invoice.currency);
  for (const c of w.clients) if (c.currency && (!client || client === c.id)) currencies.add(c.currency);
  if (!currencies.size) currencies.add(w.profile?.currency ?? "USD");
  const attention = rows.filter((row) => row.action).length;
  const open = rows.filter((row) => row.group === "open").length;
  const query = search.trim().toLowerCase();
  const matches = rows.filter(({ invoice: i, name, status, action, group }) => {
    if (filter !== "all" && !(filter === "attention" ? action : filter === group)) return false;
    return (
      !query ||
      [name, i.number, "kind" in i ? i.status : i.description, i.issued, i.currency, status, action].some((field) =>
        field?.toLowerCase().includes(query)
      )
    );
  });
  return { clients, invoices, currencies: [...currencies], attention, open, matches, unlinked };
}

function activityTotals() {
  return { open: 0, paid: 0, months: Array.from({ length: 12 }, () => ({ open: 0, paid: 0 })) };
}

// This is a private activity report, never a client balance. Track the
// historical share separately even when a month contains both kinds of work.
export function invoiceActivity(
  invoices: RecordForDisplay[],
  currency: string,
  currentYear: string,
  selectedYear?: string
) {
  const issued = invoices.filter(
    (i): i is RecordForDisplay & { issued: string } =>
      !!i.number && !!i.issued && i.currency === currency && !("kind" in i && originalState(i))
  );
  const years = new Set(issued.map((i) => i.issued.slice(0, 4)));
  if (!years.size) years.add(currentYear);
  const choices = [...years].sort().reverse();
  const year = selectedYear && years.has(selectedYear) ? selectedYear : choices[0];
  const all = activityTotals();
  const historical = activityTotals();
  for (const invoice of issued) {
    const received = invoice.total - invoice.balance;
    const month = Number(invoice.issued.slice(5, 7)) - 1;
    for (const totals of "kind" in invoice ? [all, historical] : [all]) {
      totals.open += invoice.balance;
      totals.paid += received;
      if (invoice.issued.slice(0, 4) !== year) continue;
      totals.months[month].open += invoice.balance;
      totals.months[month].paid += received;
    }
  }
  return { ...all, historical, year, years: choices };
}

export function workByClient(w: Workspace, draftId?: string) {
  const projects = new Map(w.projects.map((p) => [p.id, p]));
  const clients = new Map<string, { entry: Entry; project: Project }[]>();
  for (const entry of w.entries) {
    if (!entry.billable || !entry.rate || !entry.end || (entry.invoice && entry.invoice !== draftId)) continue;
    const project = projects.get(entry.project);
    if (!project?.client) continue;
    const work = clients.get(project.client) ?? [];
    work.push({ entry, project });
    clients.set(project.client, work);
  }
  return clients;
}
